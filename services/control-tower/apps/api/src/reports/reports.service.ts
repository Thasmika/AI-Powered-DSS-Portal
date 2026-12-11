import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import { renderWeeklyPdf, reportWorkbook, weeklyRecipientIds, weeklySummaryFor } from '@dss/server';
import {
  addendumLagDays,
  AGING_BUCKETS,
  agingBucket,
  agingCounts,
  AUDIT_DEFAULT_DAYS,
  average,
  canViewReport,
  cellText,
  completedIn,
  coverageRows,
  cycleDays,
  type DashSop,
  dayRange,
  DEFAULT_REPORT_PERIOD,
  DOCUMENT_STATUS_LABELS,
  exportFileName,
  type ExportFormat,
  exportFormatsFor,
  filterSops,
  firstPassRate,
  inRange,
  isFirstPass,
  overallCoverage,
  PERIOD_LABELS,
  periodRange,
  REPORT_AUDIT_ACTIONS,
  REPORT_COLUMNS,
  REPORT_EXPORT_ROW_LIMIT,
  REPORT_FILTERS,
  REPORT_VIEW_ROW_LIMIT,
  reportDefinition,
  type ReportDefinition,
  type ReportListItem,
  type ReportQuery,
  type ReportRow,
  REPORTS,
  type ReportView,
  ROLE_KEYS,
  ROLES,
  seesAllWarehouses,
  SLA_INDICATOR_LABELS,
  slaCompliance,
  SOP_LEVEL_LABELS,
  SOP_STATE_LABELS,
  STAGE_STATUS_LABELS,
  type TaskView,
  toCsv,
  warehouseCoverage,
  PERMISSIONS,
  type WeeklyArchiveItem,
  WEEKLY_RECIPIENT_AUDIT_ACTIONS,
  type WeeklyRecipientsView,
  wholeDaysSince,
  type WeeklySummary,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { DashboardDataService } from './dashboard-data.service.js';

type Summary = { label: string; value: string }[];

interface Built {
  rows: ReportRow[];
  total: number;
  summary: Summary;
  weekly?: WeeklySummary;
}

export interface ExportFile {
  name: string;
  type: string;
  data: Buffer;
}

const CONTENT_TYPES: Record<ExportFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  pdf: 'application/pdf',
};

const FILTER_LABELS: Record<string, string> = {
  warehouseId: 'Warehouse',
  clientId: 'Client',
  teamKey: 'Team',
  stageNo: 'Stage',
  level: 'Level',
  state: 'Status',
  period: 'Period',
  from: 'From',
  to: 'To',
  search: 'Search',
  action: 'Action',
  entityType: 'Record type',
  batchId: 'Import',
  assigneeUserId: 'Assigned to',
};

const ROLE_NAMES = new Map(ROLES.map((r) => [r.key, r.name]));

function stageText(s: { stageNo: number; name: string } | null | undefined): string | null {
  return s ? `${s.stageNo}. ${s.name}` : null;
}

function percentText(rate: { part: number; whole: number; percent: number | null }): string {
  return rate.percent === null
    ? 'Nothing to measure'
    : `${rate.percent}% (${rate.part} of ${rate.whole})`;
}

function daysText(value: number | null): string {
  return value === null ? 'Nothing to measure' : `${value} days`;
}

function sopRow(s: DashSop): ReportRow {
  return {
    sopId: s.id,
    sopCode: s.code,
    title: s.title,
    level: SOP_LEVEL_LABELS[s.level],
    warehouse: s.warehouseCode,
    client: s.clientName,
    owner: s.ownerName,
    activeVersion: s.activeVersion?.code ?? null,
    openVersion: s.openVersionCode,
    stage: stageText(s.stage),
    team: s.stage?.teamKey ?? null,
    status: s.stage ? STAGE_STATUS_LABELS[s.stage.status] : null,
    assignee: s.stage ? (s.stage.assigneeName ?? 'Not assigned') : null,
    dueAt: s.stage?.dueAt ?? null,
    sla: s.stage?.sla ? SLA_INDICATOR_LABELS[s.stage.sla] : null,
    daysInStage: s.stage ? s.stage.daysInStage : null,
    daysOverdue: s.stage ? s.stage.daysOverdue : null,
    startedAt: s.stage?.startedAt ?? null,
    updatedAt: s.updatedAt,
  };
}

function taskRow(t: TaskView): ReportRow {
  return {
    sopId: t.sopId,
    sopCode: t.sopCode,
    title: t.sopTitle,
    stage: `${t.stageNo}. ${t.stageName}`,
    team: t.teamKey,
    status: STAGE_STATUS_LABELS[t.status],
    assignee: t.assignee?.fullName ?? 'Not assigned',
    dueAt: t.dueAt,
    sla: t.sla ? SLA_INDICATOR_LABELS[t.sla] : null,
    daysOverdue: t.daysOverdue,
  };
}

function jsonText(value: Prisma.JsonValue | null): string | null {
  if (value === null || value === undefined) return null;
  const text = JSON.stringify(value);
  return text.length > 2000 ? `${text.slice(0, 1997)}...` : text;
}

/**
 * The 17 outputs (Decision Log 3.2). Anyone views operational and management reports within
 * their own scope; downloading needs the export right, and an export holds only the rows the
 * person may see (A-16). Every download is audited as REPORT_EXPORTED.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: DashboardDataService,
    private readonly tasks: TasksService,
    private readonly audit: AuditService,
  ) {}

  list(caller: Caller): ReportListItem[] {
    return REPORTS.map((r) => ({
      key: r.key,
      name: r.name,
      category: r.category,
      description: r.description,
      canView: canViewReport(r, caller.reports),
      canExport: caller.reports.includes(r.key),
    }));
  }

  private definition(key: string): ReportDefinition {
    const report = reportDefinition(key);
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }

  async view(caller: Caller, key: string, q: ReportQuery): Promise<ReportView> {
    const report = this.definition(key);
    if (!canViewReport(report, caller.reports)) {
      throw new ForbiddenException('You do not have access to this report');
    }
    const built = await this.build(caller, key, q, REPORT_VIEW_ROW_LIMIT);
    return {
      key,
      name: report.name,
      category: report.category,
      description: report.description,
      columns: REPORT_COLUMNS[key]!,
      rows: built.rows,
      total: built.total,
      summary: built.summary,
      filters: REPORT_FILTERS[key]!,
      canExport: caller.reports.includes(key),
      formats: exportFormatsFor(key),
    };
  }

  async export(
    caller: Caller,
    key: string,
    q: ReportQuery,
    format: ExportFormat,
    client: ClientInfo,
  ): Promise<ExportFile> {
    const report = this.definition(key);
    if (!caller.reports.includes(key)) {
      throw new ForbiddenException('You do not have the right to export this report');
    }
    if (!exportFormatsFor(key).includes(format)) {
      throw new BadRequestException(`${report.name} cannot be exported as ${format}`);
    }
    const now = new Date();
    const built = await this.build(caller, key, q, REPORT_EXPORT_ROW_LIMIT);
    const columns = REPORT_COLUMNS[key]!;
    const filters = await this.filterText(q);
    let data: Buffer;
    if (format === 'pdf') {
      data = await renderWeeklyPdf(built.weekly!, now);
    } else if (format === 'csv') {
      data = Buffer.from(`\uFEFF${toCsv(columns, built.rows)}`, 'utf8');
    } else {
      data = await reportWorkbook({
        title: report.name,
        columns,
        rows: built.rows,
        summary: [{ label: 'Scope', value: this.data.scopeLabel(caller) }, ...built.summary],
        filters,
        madeAt: cellText({ type: 'datetime' }, now.toISOString()),
      });
    }
    await this.audit.record({
      actorUserId: caller.id,
      action: REPORT_AUDIT_ACTIONS.EXPORTED,
      entityType: 'Report',
      entityId: key,
      after: { format, rows: built.rows.length, filters: q },
      ipAddress: client.ipAddress,
    });
    return { name: exportFileName(report, format, now), type: CONTENT_TYPES[format], data };
  }

  /**
   * The department-wide weekly PDFs the worker made. They hold every warehouse and client, so
   * only people with the weekly right who also see everything may list or download them (A-16),
   * and the people who receive them (B-08).
   */
  private async canUseArchive(caller: Caller): Promise<void> {
    if (caller.reports.includes('weekly') && this.data.seesEverything(caller)) return;
    if ((await weeklyRecipientIds(this.prisma.client)).includes(caller.id)) return;
    throw new ForbiddenException('The weekly archive covers every warehouse and client');
  }

  private canManageRecipients(caller: Caller): void {
    if (!caller.permissions.includes(PERMISSIONS.REPORT_GRANTS_MANAGE)) {
      throw new ForbiddenException('Only the administrator or the DSS Manager changes this list');
    }
  }

  /** Who receives the weekly PDF, and who can be added (B-08). */
  async weeklyRecipients(caller: Caller): Promise<WeeklyRecipientsView> {
    this.canManageRecipients(caller);
    const db = this.prisma.client;
    const person = { id: true, fullName: true, email: true } as const;
    const [managers, added, everyone] = await Promise.all([
      db.user.findMany({
        where: { isActive: true, roles: { some: { role: { key: ROLE_KEYS.DSS_MANAGER } } } },
        select: person,
        orderBy: { fullName: 'asc' },
      }),
      db.weeklyReportRecipient.findMany({
        where: { user: { isActive: true } },
        include: { user: { select: person }, addedBy: { select: { fullName: true } } },
        orderBy: { user: { fullName: 'asc' } },
      }),
      db.user.findMany({
        where: { isActive: true },
        select: { ...person, team: { select: { name: true } } },
        orderBy: { fullName: 'asc' },
      }),
    ]);
    const taken = new Set([...managers.map((m) => m.id), ...added.map((a) => a.userId)]);
    return {
      managers,
      added: added.map((a) => ({
        ...a.user,
        addedBy: a.addedBy.fullName,
        addedAt: a.addedAt.toISOString(),
      })),
      candidates: everyone
        .filter((u) => !taken.has(u.id))
        .map((u) => ({ id: u.id, fullName: u.fullName, email: u.email, team: u.team.name })),
    };
  }

  async addWeeklyRecipient(
    caller: Caller,
    userId: number,
    client: ClientInfo,
  ): Promise<WeeklyRecipientsView> {
    this.canManageRecipients(caller);
    const db = this.prisma.client;
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { fullName: true, email: true, isActive: true },
    });
    if (!user?.isActive) throw new BadRequestException('Choose an active person');
    await db.$transaction(async (tx) => {
      await tx.weeklyReportRecipient.upsert({
        where: { userId },
        update: {},
        create: { userId, addedById: caller.id },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: WEEKLY_RECIPIENT_AUDIT_ACTIONS.ADDED,
          entityType: 'User',
          entityId: String(userId),
          after: { recipient: user.fullName, email: user.email },
          ipAddress: client.ipAddress,
        },
        tx,
      );
    });
    return this.weeklyRecipients(caller);
  }

  async removeWeeklyRecipient(
    caller: Caller,
    userId: number,
    client: ClientInfo,
  ): Promise<WeeklyRecipientsView> {
    this.canManageRecipients(caller);
    const db = this.prisma.client;
    const row = await db.weeklyReportRecipient.findUnique({
      where: { userId },
      include: { user: { select: { fullName: true, email: true } } },
    });
    if (!row) throw new NotFoundException('This person is not on the list');
    await db.$transaction(async (tx) => {
      await tx.weeklyReportRecipient.delete({ where: { userId } });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: WEEKLY_RECIPIENT_AUDIT_ACTIONS.REMOVED,
          entityType: 'User',
          entityId: String(userId),
          before: { recipient: row.user.fullName, email: row.user.email },
          ipAddress: client.ipAddress,
        },
        tx,
      );
    });
    return this.weeklyRecipients(caller);
  }

  async weeklyArchive(caller: Caller): Promise<WeeklyArchiveItem[]> {
    await this.canUseArchive(caller);
    const rows = await this.prisma.client.weeklyReport.findMany({
      orderBy: { weekEnding: 'desc' },
      take: 104,
    });
    return rows.map((r) => ({
      id: r.id,
      weekEnding: r.weekEnding.toISOString().slice(0, 10),
      sizeBytes: r.sizeBytes,
      generatedAt: r.generatedAt.toISOString(),
    }));
  }

  async weeklyArchiveFile(
    caller: Caller,
    id: number,
    client: ClientInfo,
    mode: 'download' | 'view' = 'download',
  ): Promise<{ name: string; key: string; size: number }> {
    await this.canUseArchive(caller);
    const row = await this.prisma.client.weeklyReport.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Weekly report not found');
    const weekEnding = row.weekEnding.toISOString().slice(0, 10);
    await this.audit.record({
      actorUserId: caller.id,
      action: REPORT_AUDIT_ACTIONS.EXPORTED,
      entityType: 'Report',
      entityId: 'weekly',
      after: { format: 'pdf', archive: weekEnding, mode },
      ipAddress: client.ipAddress,
    });
    return {
      name: `Weekly management report ${weekEnding}.pdf`,
      key: row.storageKey,
      size: row.sizeBytes,
    };
  }

  /** Filters as words for the export's About sheet. */
  private async filterText(q: ReportQuery): Promise<Summary> {
    const db = this.prisma.client;
    const out: Summary = [];
    for (const [key, value] of Object.entries(q)) {
      if (value === undefined || value === '') continue;
      let text = String(value);
      if (key === 'warehouseId') {
        text = (await db.warehouse.findUnique({ where: { id: Number(value) } }))?.code ?? text;
      } else if (key === 'clientId') {
        text = (await db.client.findUnique({ where: { id: Number(value) } }))?.name ?? text;
      } else if (key === 'period') {
        text = PERIOD_LABELS[value as keyof typeof PERIOD_LABELS] ?? text;
      } else if (key === 'state') {
        text = SOP_STATE_LABELS[value as keyof typeof SOP_STATE_LABELS] ?? text;
      }
      out.push({ label: FILTER_LABELS[key] ?? key, value: text });
    }
    return out;
  }

  private limit(rows: ReportRow[], limit: number, summary: Summary, weekly?: WeeklySummary): Built {
    return { rows: rows.slice(0, limit), total: rows.length, summary, weekly };
  }

  /** The SOPs in scope with the filters every SOP-based report shares. */
  private async scopedSops(caller: Caller, q: ReportQuery) {
    const now = new Date();
    const ctx = await this.data.context(now);
    const all = await this.data.sops(caller, ctx);
    const search = q.search?.toLowerCase();
    const sops = filterSops(all, q, now).filter(
      (s) =>
        (!q.stageNo || s.stage?.stageNo === q.stageNo) &&
        (!q.level || s.level === q.level) &&
        (!q.assigneeUserId || s.stage?.assigneeId === q.assigneeUserId) &&
        (!search ||
          s.code.toLowerCase().includes(search) ||
          s.title.toLowerCase().includes(search) ||
          (s.clientName ?? '').toLowerCase().includes(search)),
    );
    return { ctx, now, sops };
  }

  private sopFilter(q: ReportQuery): Prisma.SopWhereInput {
    return {
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.clientId ? { clientId: q.clientId } : {}),
      ...(q.level ? { level: q.level } : {}),
    };
  }

  private async build(caller: Caller, key: string, q: ReportQuery, limit: number): Promise<Built> {
    const now = new Date();
    const range = periodRange(q.period ?? DEFAULT_REPORT_PERIOD, now);
    const periodLabel = PERIOD_LABELS[q.period ?? DEFAULT_REPORT_PERIOD];

    switch (key) {
      case 'register': {
        const { sops } = await this.scopedSops(caller, q);
        return this.limit(sops.map(sopRow), limit, [
          { label: 'SOPs', value: String(sops.length) },
          { label: 'In workflow', value: String(sops.filter((s) => s.workflowId).length) },
        ]);
      }

      case 'mytasks': {
        const list = q.teamKey
          ? await this.tasks.teamQueue(caller, q.teamKey)
          : await this.tasks.myTasks(caller);
        return this.limit(list.tasks.map(taskRow), limit, [
          {
            label: q.teamKey ? `Team queue ${q.teamKey}` : 'My tasks',
            value: String(list.tasks.length),
          },
          {
            label: 'Over SLA',
            value: String(list.tasks.filter((t) => t.sla === 'OVER_SLA').length),
          },
        ]);
      }

      case 'oversla':
      case 'longwait': {
        const { ctx, sops } = await this.scopedSops(caller, q);
        const late = sops
          .filter(
            (s) =>
              s.stage?.sla === 'OVER_SLA' &&
              (key === 'oversla' || s.stage.daysOverdue >= ctx.longWaitingDays),
          )
          .sort((a, b) => (b.stage?.daysOverdue ?? 0) - (a.stage?.daysOverdue ?? 0));
        const summary: Summary = [{ label: 'Open stages over SLA', value: String(late.length) }];
        if (key === 'longwait') {
          summary.push({
            label: 'Long-waiting threshold',
            value: `${ctx.longWaitingDays} SLA days past the due date`,
          });
        }
        return this.limit(late.map(sopRow), limit, summary);
      }

      case 'drill': {
        const { sops } = await this.scopedSops(caller, q);
        const open = sops.filter((s) => s.stage);
        return this.limit(open.map(sopRow), limit, [
          { label: 'Open SOPs in this cell', value: String(open.length) },
        ]);
      }

      case 'client': {
        return this.clientList(caller, q, limit);
      }

      case 'addpending': {
        const { now: at, sops } = await this.scopedSops(caller, q);
        const pending = sops.filter(
          (s) => s.level === 'CLIENT' && s.activeVersion?.addendumPending,
        );
        const rows = pending.map((s) => ({
          ...sopRow(s),
          mbdOwner: s.mbdOwnerName,
          version: s.activeVersion!.code,
          effectiveAt: s.activeVersion!.effectiveAt,
          daysPending: wholeDaysSince(s.activeVersion!.effectiveAt, at),
          stage7: s.stage?.stageNo === 7 ? STAGE_STATUS_LABELS[s.stage.status] : 'Not open',
        }));
        rows.sort((a, b) => b.daysPending - a.daysPending);
        return this.limit(rows, limit, [{ label: 'Addendum pending', value: String(rows.length) }]);
      }

      case 'cycle': {
        const versions = completedIn(
          await this.data.versions(caller, range, this.sopFilter(q)),
          range,
        );
        const rows = versions.map((v) => ({
          sopId: v.sopId,
          sopCode: v.sopCode,
          version: v.versionCode,
          warehouse: v.warehouseCode,
          client: v.clientCode,
          startedAt: v.startedAt,
          completedAt: v.completedAt,
          cycleDays: cycleDays(v),
          ...Object.fromEntries(
            [1, 2, 3, 4, 5, 6, 7].map((n) => [`stage${n}Days`, v.stageDays[n] ?? null]),
          ),
        }));
        const summary: Summary = [
          { label: 'Period', value: periodLabel },
          { label: 'Versions completed', value: String(versions.length) },
          {
            label: 'Average cycle time',
            value: daysText(average(rows.map((r) => r.cycleDays).filter((d) => d !== null))),
          },
        ];
        for (const n of [1, 2, 3, 4, 5, 6, 7]) {
          const values = versions.map((v) => v.stageDays[n]).filter((d) => d !== undefined);
          if (values.length > 0) {
            summary.push({ label: `Average stage ${n}`, value: daysText(average(values)) });
          }
        }
        return this.limit(rows, limit, summary);
      }

      case 'slacomp': {
        const done = (await this.data.done(caller, range, this.sopFilter(q))).filter(
          (d) => (!q.teamKey || d.teamKey === q.teamKey) && (!q.stageNo || d.stageNo === q.stageNo),
        );
        const rows = done.map((d) => ({
          sopId: d.sopId,
          sopCode: d.sopCode,
          version: d.versionCode,
          warehouse: d.warehouseCode,
          stage: `${d.stageNo}. ${d.stageName}`,
          team: d.teamKey,
          assignee: d.assigneeName,
          startedAt: d.startedAt,
          dueAt: d.dueAt,
          completedAt: d.completedAt,
          onTime: d.onTime,
        }));
        const summary: Summary = [
          { label: 'Period', value: periodLabel },
          { label: 'SLA compliance', value: percentText(slaCompliance(done)) },
        ];
        for (const team of ['DSS', 'MBD', 'OPS'] as const) {
          const mine = done.filter((d) => d.teamKey === team);
          if (mine.length > 0) {
            summary.push({
              label: `SLA compliance ${team}`,
              value: percentText(slaCompliance(mine)),
            });
          }
        }
        return this.limit(rows, limit, summary);
      }

      case 'coverage': {
        const ctx = await this.data.context(now);
        const [links, sops, warehouses] = await Promise.all([
          this.data.coverageLinks(caller, q.warehouseId),
          this.data.sops(caller, ctx, { level: 'CLIENT' }),
          this.data.warehouses(caller, q.warehouseId),
        ]);
        const cover = coverageRows(links, sops);
        const rows = cover.map((r) => ({
          sopId: r.sop?.id ?? null,
          sopCode: r.sop?.code ?? null,
          warehouse: r.warehouseCode,
          client: r.clientName,
          activeVersion: r.sop?.activeVersion?.code ?? null,
          covered: r.covered,
        }));
        const summary: Summary = [
          { label: 'Coverage, all', value: percentText(overallCoverage(cover)) },
        ];
        for (const w of warehouses) {
          const rate = warehouseCoverage(cover, w.id);
          if (rate.whole > 0)
            summary.push({ label: `Coverage ${w.code}`, value: percentText(rate) });
        }
        return this.limit(rows, limit, summary);
      }

      case 'aging': {
        const { sops } = await this.scopedSops(caller, q);
        const open = sops
          .filter((s) => s.stage)
          .sort((a, b) => b.stage!.daysInStage - a.stage!.daysInStage);
        const counts = agingCounts(open);
        return this.limit(
          open.map((s) => ({ ...sopRow(s), bucket: agingBucket(s.stage!.daysInStage) })),
          limit,
          AGING_BUCKETS.map((b) => ({ label: `${b} days`, value: String(counts[b]) })),
        );
      }

      case 'firstpass': {
        const versions = (await this.data.versions(caller, range, this.sopFilter(q))).filter((v) =>
          inRange(v.publishedAt, range),
        );
        const rows = versions.map((v) => ({
          sopId: v.sopId,
          sopCode: v.sopCode,
          version: v.versionCode,
          warehouse: v.warehouseCode,
          level: SOP_LEVEL_LABELS[v.level],
          publishedAt: v.publishedAt,
          drafts: v.drafts,
          returns: v.returns,
          firstPass: isFirstPass(v),
        }));
        return this.limit(rows, limit, [
          { label: 'Period', value: periodLabel },
          { label: 'First-pass rate', value: percentText(firstPassRate(versions, range)) },
        ]);
      }

      case 'addlag': {
        const versions = (
          await this.data.versions(caller, range, { ...this.sopFilter(q), level: 'CLIENT' })
        ).filter((v) => inRange(v.publishedAt, range));
        const rows = versions.map((v) => ({
          sopId: v.sopId,
          sopCode: v.sopCode,
          version: v.versionCode,
          warehouse: v.warehouseCode,
          client: v.clientCode,
          publishedAt: v.publishedAt,
          addendumAt: v.addendumAt,
          lagDays: addendumLagDays(v),
        }));
        const lags = rows.map((r) => r.lagDays).filter((d) => d !== null);
        return this.limit(rows, limit, [
          { label: 'Period', value: periodLabel },
          { label: 'Average addendum lag', value: daysText(average(lags)) },
          { label: 'Still pending', value: String(rows.length - lags.length) },
        ]);
      }

      case 'weekly': {
        const warehouses = await this.data.warehouses(caller, q.warehouseId);
        const weekly = await weeklySummaryFor(
          this.prisma.client,
          this.data.sopWhere(caller, this.sopFilter(q)),
          warehouses,
          this.data.scopeLabel(caller),
          now,
        );
        const rows: ReportRow[] = [
          ...weekly.headline.map((h) => ({ section: 'Headline', item: h.label, value: h.value })),
          ...weekly.warehouses.map((w) => ({
            section: 'By warehouse',
            item: w.code,
            value: `${w.open} in workflow, ${w.overSla} over SLA, ${w.published} new Active`,
          })),
          ...weekly.overdue.map((o) => ({
            section: 'Most overdue',
            item: o.sopCode,
            value: `${o.stage} (${o.team}), ${o.assignee}, ${o.daysOverdue} SLA days over`,
          })),
        ];
        return this.limit(
          rows,
          limit,
          [
            {
              label: 'Week',
              value: `${cellText({ type: 'date' }, weekly.from)} to ${cellText({ type: 'date' }, weekly.to)}`,
            },
            { label: 'Scope', value: weekly.scopeLabel },
          ],
          weekly,
        );
      }

      case 'audit':
        return this.auditLog(q, limit);

      case 'importerr': {
        const issues = await this.prisma.client.importIssue.findMany({
          where: q.batchId ? { batchId: q.batchId } : {},
          include: { batch: { select: { workbookName: true, status: true } } },
          orderBy: [{ batchId: 'desc' }, { rowNumber: 'asc' }, { id: 'asc' }],
          take: limit + 1,
        });
        const rows = issues.map((i) => ({
          batchId: i.batchId,
          workbook: i.batch.workbookName,
          batchStatus: i.batch.status,
          rowNumber: i.rowNumber,
          column: i.column,
          severity: i.severity === 'ERROR' ? 'Error' : 'Warning',
          message: i.message,
        }));
        return this.limit(rows, limit, [
          {
            label: 'Problems',
            value: rows.length > limit ? `More than ${limit}` : String(rows.length),
          },
        ]);
      }

      case 'users':
        return this.userAccess(q, limit);

      default:
        throw new NotFoundException('Report not found');
    }
  }

  /** Every version of every client SOP in scope, Active and Obsolete (BRS 5.6 Client view). */
  private async clientList(caller: Caller, q: ReportQuery, limit: number): Promise<Built> {
    const ctx = await this.data.context();
    const where = { ...this.sopFilter(q), level: 'CLIENT' as const };
    const [sops, versions] = await Promise.all([
      this.data.sops(caller, ctx, where),
      this.prisma.client.sopVersion.findMany({
        where: { sop: this.data.sopWhere(caller, where) },
        select: {
          sopId: true,
          code: true,
          versionNo: true,
          documentStatus: true,
          effectiveAt: true,
          addendumPending: true,
          supersededBy: { select: { code: true } },
        },
        orderBy: { versionNo: 'desc' },
      }),
    ]);
    const byId = new Map(sops.map((s) => [s.id, s]));
    const rows: ReportRow[] = [];
    for (const s of [...sops].sort(
      (a, b) =>
        (a.clientName ?? '').localeCompare(b.clientName ?? '') ||
        a.warehouseCode.localeCompare(b.warehouseCode),
    )) {
      for (const v of versions.filter((x) => x.sopId === s.id)) {
        const open = s.openVersionCode === v.code;
        rows.push({
          sopId: s.id,
          sopCode: s.code,
          title: s.title,
          client: byId.get(s.id)?.clientName ?? null,
          warehouse: s.warehouseCode,
          version: v.code,
          documentStatus: DOCUMENT_STATUS_LABELS[v.documentStatus],
          effectiveAt: v.effectiveAt?.toISOString() ?? null,
          supersededBy: v.supersededBy?.code ?? null,
          addendum:
            v.documentStatus !== 'ACTIVE' && v.documentStatus !== 'OBSOLETE'
              ? 'Not yet'
              : v.addendumPending
                ? 'Pending'
                : 'Updated',
          stage: open ? stageText(s.stage) : null,
        });
      }
    }
    return this.limit(rows, limit, [
      { label: 'Client SOPs', value: String(sops.length) },
      { label: 'Versions', value: String(rows.length) },
    ]);
  }

  /** The audit log (PLT-08), newest first; the last AUDIT_DEFAULT_DAYS days unless dated. */
  private async auditLog(q: ReportQuery, limit: number): Promise<Built> {
    const now = new Date();
    const range = dayRange(q.from, q.to, now);
    const from = range.from ?? new Date(now.getTime() - AUDIT_DEFAULT_DAYS * 86_400_000);
    const search = q.search?.trim();
    const where: Prisma.AuditLogWhereInput = {
      occurredAt: { gte: from, lte: range.to },
      ...(q.action ? { action: { contains: q.action } } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(search
        ? {
            OR: [
              { entityId: search },
              { actor: { fullName: { contains: search } } },
              { actor: { email: { contains: search.toLowerCase() } } },
            ],
          }
        : {}),
    };
    const db = this.prisma.client;
    const [total, entries] = await Promise.all([
      db.auditLog.count({ where }),
      db.auditLog.findMany({
        where,
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: limit,
      }),
    ]);
    return {
      rows: entries.map((e) => ({
        occurredAt: e.occurredAt.toISOString(),
        actor: e.actor?.fullName ?? 'System',
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
        ipAddress: e.ipAddress,
        before: jsonText(e.beforeValue),
        after: jsonText(e.afterValue),
      })),
      total,
      summary: [
        { label: 'From', value: cellText({ type: 'date' }, from.toISOString()) },
        { label: 'Entries', value: String(total) },
      ],
    };
  }

  /** Who can access the system and with what scope (Step 2 guide 8). */
  private async userAccess(q: ReportQuery, limit: number): Promise<Built> {
    const search = q.search?.trim();
    const users = await this.prisma.client.user.findMany({
      where: search
        ? {
            OR: [{ fullName: { contains: search } }, { email: { contains: search.toLowerCase() } }],
          }
        : {},
      include: {
        team: { select: { key: true, name: true } },
        roles: { include: { role: { select: { key: true } } } },
        warehouses: { include: { warehouse: { select: { code: true } } } },
        siteHeadOf: { select: { code: true }, orderBy: { code: 'asc' } },
      },
      orderBy: { fullName: 'asc' },
    });
    const rows = users.map((u) => {
      const roles = u.roles.map((r) => r.role.key);
      return {
        fullName: u.fullName,
        email: u.email,
        team: u.team.name,
        roles: roles.map((r) => ROLE_NAMES.get(r as never) ?? r).join(', '),
        warehouses: seesAllWarehouses(roles, u.team.key)
          ? 'All'
          : u.warehouses
              .map((w) => w.warehouse.code)
              .sort()
              .join(', ') || 'None',
        siteHeadOf: u.siteHeadOf.map((w) => w.code).join(', ') || null,
        active: u.isActive,
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      };
    });
    return this.limit(rows, limit, [
      { label: 'Users', value: String(rows.length) },
      { label: 'Active', value: String(rows.filter((r) => r.active).length) },
    ]);
  }
}
