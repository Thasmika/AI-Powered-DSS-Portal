import { Injectable, NotFoundException } from '@nestjs/common';
import {
  average,
  type ClientDashboardView,
  compareSops,
  completedIn,
  coverageRows,
  cycleDays,
  dashboardAlerts,
  type DashSop,
  filterSops,
  type HomeQuery,
  type HomeView,
  inRange,
  type ModuleHealth,
  PERIOD_LABELS,
  percentOf,
  periodRange,
  REGISTER_PREVIEW_ROWS,
  slaCompliance,
  type SopDashboardQuery,
  type SopDashboardView,
  sopKpis,
  stagePipeline,
  teamWorkload,
  warehouseBars,
  warehouseCoverage,
  warehouseStageHeat,
  type WarehouseDashboardView,
} from '@dss/shared';
import { clientScope, sopScope, warehouseScope } from '../access/access.service.js';
import type { Caller } from '../common/caller.js';
import { PrismaService } from '../database/prisma.service.js';
import { TasksService } from '../tasks/tasks.service.js';
import { DashboardDataService } from './dashboard-data.service.js';

const SOP_MODULE = 'sop';
const HOME_ALERTS = 8;
const PAGE_ALERTS = 10;
const HOME_TASKS = 5;

/** The SOP module's own pages; other modules show their open and completed work items only. */
const MODULE_DASHBOARDS: Record<string, string> = { [SOP_MODULE]: '/dashboard/sop' };

/** Home (BRS section 4) and the SOP dashboard pages (BRS 5.6). */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: DashboardDataService,
    private readonly tasks: TasksService,
  ) {}

  async home(caller: Caller, q: HomeQuery): Promise<HomeView> {
    const now = new Date();
    const range = periodRange(q.period, now);
    const periodLabel = PERIOD_LABELS[q.period];
    const visible = caller.modules.filter((m) => !q.module || m.key === q.module);
    const withSop = visible.some((m) => m.key === SOP_MODULE);
    const where = q.warehouseId ? { warehouseId: q.warehouseId } : {};

    const ctx = await this.data.context(now);
    const [sops, versions, done, warehouses, mine] = await Promise.all([
      withSop ? this.data.sops(caller, ctx, where) : Promise.resolve([]),
      withSop ? this.data.versions(caller, range, where) : Promise.resolve([]),
      withSop ? this.data.done(caller, range, where) : Promise.resolve([]),
      this.data.warehouses(caller, q.warehouseId),
      withSop ? this.tasks.myTasks(caller) : Promise.resolve(null),
    ]);

    const completed = completedIn(versions, range);
    const open = sops.filter((s) => s.workflowId !== null);
    const overSla = open.filter((s) => s.stage?.sla === 'OVER_SLA').length;
    const codes = new Set(warehouses.map((w) => w.code));
    const myTasks = (mine?.tasks ?? []).filter((t) => !q.warehouseId || codes.has(t.warehouseCode));

    const modules: ModuleHealth[] = [];
    for (const m of visible) {
      if (m.key === SOP_MODULE) {
        modules.push({
          key: m.key,
          name: m.name,
          open: open.length,
          completed: completed.length,
          completionPercent: percentOf(completed.length, completed.length + open.length),
          link: MODULE_DASHBOARDS[m.key] ?? null,
        });
      } else {
        modules.push(await this.workItemHealth(caller, m, range, q.warehouseId));
      }
    }

    return {
      period: q.period,
      periodLabel,
      warehouseId: q.warehouseId ?? null,
      module: q.module ?? null,
      kpis: {
        openItems:
          open.length + modules.filter((m) => m.key !== SOP_MODULE).reduce((n, m) => n + m.open, 0),
        overSla,
        completed: modules.reduce((n, m) => n + m.completed, 0),
        avgCycleDays: average(completed.map(cycleDays).filter((d): d is number => d !== null)),
      },
      byWarehouse: warehouseBars(sops, completed, warehouses),
      byTeam: teamWorkload(sops).map((t) => ({ teamKey: t.teamKey, open: t.open })),
      alerts: dashboardAlerts(sops, {
        escalationDays: ctx.escalationDays,
        longWaitingDays: ctx.longWaitingDays,
        published: versions.filter((v) => inRange(v.publishedAt, range)).length,
        compliance: slaCompliance(done),
        periodLabel,
      }).slice(0, HOME_ALERTS),
      myTasks: myTasks.slice(0, HOME_TASKS),
      myTasksTotal: myTasks.length,
      modules,
    };
  }

  /** A module without its own dashboard: open and completed work items (PLT-04). */
  private async workItemHealth(
    caller: Caller,
    module: { key: string; name: string },
    range: ReturnType<typeof periodRange>,
    warehouseId?: number,
  ): Promise<ModuleHealth> {
    const where = {
      module: { key: module.key },
      warehouse: warehouseScope(caller),
      ...(warehouseId ? { warehouseId } : {}),
    };
    const [open, completed] = await Promise.all([
      this.prisma.client.workItem.count({ where: { ...where, status: 'IN_PROGRESS' } }),
      this.prisma.client.workItem.count({
        where: {
          ...where,
          status: 'COMPLETED',
          updatedAt: range.from ? { gte: range.from, lte: range.to } : { lte: range.to },
        },
      }),
    ]);
    return {
      key: module.key,
      name: module.name,
      open,
      completed,
      completionPercent: percentOf(completed, completed + open),
      link: MODULE_DASHBOARDS[module.key] ?? null,
    };
  }

  async sop(caller: Caller, q: SopDashboardQuery): Promise<SopDashboardView> {
    const now = new Date();
    const month = periodRange('month', now);
    const ctx = await this.data.context(now);
    const [all, names, warehouses, versions, done] = await Promise.all([
      this.data.sops(caller, ctx),
      this.data.stageNames(),
      this.data.warehouses(caller, q.warehouseId),
      this.data.versions(caller, month),
      this.data.done(caller, month),
    ]);
    const sops = filterSops(all, q, now);
    const stageNos = [...names.keys()].sort((a, b) => a - b);
    const inFilter = (warehouseId: number) => !q.warehouseId || warehouseId === q.warehouseId;
    return {
      kpis: sopKpis(sops),
      pipeline: stagePipeline(sops, names),
      heat: {
        warehouses: warehouses.map((w) => ({ id: w.id, code: w.code })),
        stages: stageNos.map((stageNo) => ({ stageNo, name: names.get(stageNo)! })),
        cells: warehouseStageHeat(
          sops,
          warehouses.map((w) => w.id),
          stageNos,
        ),
      },
      teams: teamWorkload(sops),
      alerts: dashboardAlerts(sops, {
        escalationDays: ctx.escalationDays,
        longWaitingDays: ctx.longWaitingDays,
        published: versions.filter((v) => inFilter(v.warehouseId) && inRange(v.publishedAt, month))
          .length,
        compliance: slaCompliance(done.filter((d) => inFilter(d.warehouseId))),
        periodLabel: PERIOD_LABELS.month,
      }).slice(0, PAGE_ALERTS),
      register: [...sops].sort(compareSops).slice(0, REGISTER_PREVIEW_ROWS),
      registerTotal: sops.length,
    };
  }

  async warehouse(caller: Caller, id: number): Promise<WarehouseDashboardView> {
    const warehouse = await this.prisma.client.warehouse.findFirst({
      where: { AND: [{ id }, warehouseScope(caller)] },
      include: { siteHead: { select: { fullName: true } } },
    });
    if (!warehouse) throw new NotFoundException('Warehouse not found');
    const ctx = await this.data.context();
    const [sops, links] = await Promise.all([
      this.data.sops(caller, ctx, { warehouseId: id }),
      this.data.coverageLinks(caller, id),
    ]);
    const clients = coverageRows(links, sops);
    return {
      warehouse: {
        id: warehouse.id,
        code: warehouse.code,
        name: warehouse.name,
        siteHead: warehouse.siteHead?.fullName ?? null,
      },
      kpis: { ...sopKpis(sops), coverage: warehouseCoverage(clients, id) },
      clients,
      general: sops.find((s) => s.level === 'WAREHOUSE') ?? null,
      acknowledgements: sops.filter((s) => s.stage?.stageNo === 5).sort(compareSops),
    };
  }

  async client(caller: Caller, id: number): Promise<ClientDashboardView> {
    const db = this.prisma.client;
    const client = await db.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      include: { mbdOwner: { select: { fullName: true } } },
    });
    if (!client) throw new NotFoundException('Client not found');
    const ctx = await this.data.context();
    const sops = await this.data.sops(caller, ctx, { clientId: id });
    const sopIds = sops.map((s) => s.id);
    const [versions, history] = await Promise.all([
      db.sopVersion.findMany({
        where: { sop: { AND: [sopScope(caller), { clientId: id }] } },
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
      db.auditLog.findMany({
        where: { entityType: 'Sop', entityId: { in: sopIds.map(String) } },
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 100,
      }),
    ]);
    const codeOf = new Map(sops.map((s) => [String(s.id), s.code]));
    return {
      client: {
        id: client.id,
        code: client.code,
        name: client.name,
        mbdOwner: client.mbdOwner?.fullName ?? null,
      },
      sops: sops.map((sop: DashSop) => ({
        sop,
        versions: versions
          .filter((v) => v.sopId === sop.id)
          .map((v) => ({
            code: v.code,
            versionNo: v.versionNo,
            documentStatus: v.documentStatus,
            effectiveAt: v.effectiveAt?.toISOString() ?? null,
            addendumPending: v.addendumPending,
            supersededBy: v.supersededBy?.code ?? null,
          })),
      })),
      history: history.map((h) => ({
        occurredAt: h.occurredAt.toISOString(),
        actor: h.actor?.fullName ?? null,
        action: h.action,
        sopCode: codeOf.get(h.entityId) ?? h.entityId,
      })),
    };
  }
}
