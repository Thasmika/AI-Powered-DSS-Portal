import type { Prisma, PrismaClient } from '@dss/db';
import {
  type CalendarOptions,
  type CoverageLink,
  type DashDoneStage,
  type DashSop,
  type DashVersion,
  type DateRange,
  effectiveSettingValue,
  SETTING_KEYS,
  type SettingKey,
  slaDaysOverdue,
  slaIndicator,
  type StageStatus,
  wholeDaysSince,
  WORKFLOW_KEYS,
  type WorkflowSnapshot,
} from '@dss/shared';

/**
 * Loads the records the dashboards, reports and weekly PDF count (Step 9). Every loader takes
 * the SOP filter of the person asking (the API's sopScope), so a dashboard never counts what
 * that person may not see; the weekly job passes an empty filter for the whole department.
 */

const OPEN: StageStatus[] = ['IN_PROGRESS', 'AWAITING_INPUT', 'ON_HOLD'];

export interface DashboardContext {
  now: Date;
  dueSoonDays: number;
  longWaitingDays: number;
  escalationDays: number;
  calendar: CalendarOptions;
}

export async function numberSetting(db: PrismaClient, key: SettingKey): Promise<number> {
  const row = await db.setting.findUnique({ where: { key } });
  return effectiveSettingValue(key, row?.value);
}

export async function holidaySet(db: PrismaClient): Promise<Set<string>> {
  const rows = await db.holiday.findMany({ select: { date: true } });
  return new Set(rows.map((h) => h.date.toISOString().slice(0, 10)));
}

export async function dashboardContext(
  db: PrismaClient,
  now = new Date(),
): Promise<DashboardContext> {
  const [dueSoonDays, longWaitingDays, escalationDays, holidays] = await Promise.all([
    numberSetting(db, SETTING_KEYS.SLA_DUE_SOON_DAYS),
    numberSetting(db, SETTING_KEYS.SLA_LONG_WAITING_DAYS),
    numberSetting(db, SETTING_KEYS.SLA_ESCALATION_DAYS),
    holidaySet(db),
  ]);
  return { now, dueSoonDays, longWaitingDays, escalationDays, calendar: { holidays } };
}

/** Stage names of the client workflow (stages 1 to 7), for history rows and the pipeline. */
export async function stageNames(db: PrismaClient): Promise<Map<number, string>> {
  const stages = await db.stageDefinition.findMany({
    where: { definition: { key: WORKFLOW_KEYS.SOP_CLIENT } },
    select: { stageNo: true, name: true },
    orderBy: { stageNo: 'asc' },
  });
  return new Map(stages.map((s) => [s.stageNo, s.name]));
}

const sopSelect = {
  id: true,
  code: true,
  title: true,
  level: true,
  warehouseId: true,
  clientId: true,
  updatedAt: true,
  warehouse: { select: { code: true } },
  client: { select: { code: true, name: true, mbdOwner: { select: { fullName: true } } } },
  owner: { select: { fullName: true } },
  currentActiveVersion: { select: { code: true, effectiveAt: true, addendumPending: true } },
  versions: { where: { openKey: { not: null } }, select: { code: true } },
  workflows: {
    where: { runningKey: { not: null } },
    select: {
      id: true,
      currentStageNo: true,
      draftNo: true,
      snapshot: true,
      tasks: {
        where: { status: { in: OPEN } },
        select: {
          id: true,
          stageNo: true,
          draftNo: true,
          teamKey: true,
          status: true,
          startedAt: true,
          dueAt: true,
          pausedRemainingSeconds: true,
          assignee: { select: { id: true, fullName: true } },
        },
      },
    },
  },
} satisfies Prisma.SopSelect;

type SopRow = Prisma.SopGetPayload<{ select: typeof sopSelect }>;

function toDashSop(row: SopRow, ctx: DashboardContext): DashSop {
  const workflow = row.workflows[0] ?? null;
  const task = workflow?.tasks.find(
    (t) => t.stageNo === workflow.currentStageNo && t.draftNo === workflow.draftNo,
  );
  let stage: DashSop['stage'] = null;
  if (workflow && task) {
    const snapshot = workflow.snapshot as unknown as WorkflowSnapshot;
    const clock = {
      status: task.status,
      dueAt: task.dueAt?.toISOString() ?? null,
      pausedRemainingSeconds: task.pausedRemainingSeconds,
    };
    stage = {
      taskId: task.id,
      stageNo: task.stageNo,
      name:
        snapshot.stages.find((s) => s.stageNo === task.stageNo)?.name ?? `Stage ${task.stageNo}`,
      teamKey: task.teamKey,
      status: task.status,
      assigneeId: task.assignee?.id ?? null,
      assigneeName: task.assignee?.fullName ?? null,
      startedAt: task.startedAt?.toISOString() ?? null,
      dueAt: clock.dueAt,
      sla: slaIndicator(clock, ctx.now, ctx.dueSoonDays, ctx.calendar),
      daysInStage: wholeDaysSince(task.startedAt, ctx.now),
      daysOverdue: Math.floor(slaDaysOverdue(clock, ctx.now, ctx.calendar)),
    };
  }
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    level: row.level,
    warehouseId: row.warehouseId,
    warehouseCode: row.warehouse.code,
    clientId: row.clientId,
    clientCode: row.client?.code ?? null,
    clientName: row.client?.name ?? null,
    ownerName: row.owner.fullName,
    mbdOwnerName: row.client?.mbdOwner?.fullName ?? null,
    activeVersion: row.currentActiveVersion
      ? {
          code: row.currentActiveVersion.code,
          effectiveAt: row.currentActiveVersion.effectiveAt?.toISOString() ?? null,
          addendumPending: row.currentActiveVersion.addendumPending,
        }
      : null,
    openVersionCode: row.versions[0]?.code ?? null,
    workflowId: workflow?.id ?? null,
    stage,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Every SOP matching the filter, with where its work is now. */
export async function loadDashSops(
  db: PrismaClient,
  where: Prisma.SopWhereInput,
  ctx: DashboardContext,
): Promise<DashSop[]> {
  const rows = await db.sop.findMany({ where, select: sopSelect, orderBy: { code: 'asc' } });
  return rows.map((row) => toDashSop(row, ctx));
}

function timeFilter(range: DateRange): Prisma.DateTimeFilter {
  return range.from ? { gte: range.from, lte: range.to } : { lte: range.to };
}

/** Stages completed inside the range (SLA compliance). Skipped stages are not counted. */
export async function loadDoneStages(
  db: PrismaClient,
  sopWhere: Prisma.SopWhereInput,
  range: DateRange,
  names: ReadonlyMap<number, string>,
): Promise<DashDoneStage[]> {
  const rows = await db.stageTask.findMany({
    where: { status: 'COMPLETED', completedAt: timeFilter(range), workflow: { sop: sopWhere } },
    select: {
      stageNo: true,
      teamKey: true,
      startedAt: true,
      dueAt: true,
      completedAt: true,
      assignee: { select: { fullName: true } },
      workflow: {
        select: {
          version: { select: { code: true } },
          sop: {
            select: {
              id: true,
              code: true,
              warehouseId: true,
              warehouse: { select: { code: true } },
              client: { select: { code: true } },
            },
          },
        },
      },
    },
    orderBy: { completedAt: 'desc' },
  });
  return rows.map((row) => {
    const sop = row.workflow.sop;
    const completedAt = row.completedAt!;
    return {
      sopId: sop.id,
      sopCode: sop.code,
      warehouseId: sop.warehouseId,
      warehouseCode: sop.warehouse.code,
      clientCode: sop.client?.code ?? null,
      versionCode: row.workflow.version.code,
      stageNo: row.stageNo,
      stageName: names.get(row.stageNo) ?? `Stage ${row.stageNo}`,
      teamKey: row.teamKey,
      assigneeName: row.assignee?.fullName ?? null,
      startedAt: row.startedAt?.toISOString() ?? null,
      dueAt: row.dueAt?.toISOString() ?? null,
      completedAt: completedAt.toISOString(),
      onTime: !row.dueAt || completedAt.getTime() <= row.dueAt.getTime(),
    };
  });
}

/**
 * Workflow runs that started, published or completed inside the range, with the timings the
 * cycle-time, first-pass and addendum-lag reports need. Cancelled runs are left out.
 */
export async function loadDashVersions(
  db: PrismaClient,
  sopWhere: Prisma.SopWhereInput,
  range: DateRange,
): Promise<DashVersion[]> {
  const when = timeFilter(range);
  const live = { sop: sopWhere, status: { not: 'CANCELLED' } } satisfies Prisma.WorkflowWhereInput;
  // Three indexed lookups instead of one OR with a subquery, which MySQL answers by reading
  // every workflow (over 60 seconds at the BRS design size, Step 10 volume test).
  const [started, completed, published] = await Promise.all([
    db.workflow.findMany({ where: { ...live, startedAt: when }, select: { id: true } }),
    db.workflow.findMany({ where: { ...live, completedAt: when }, select: { id: true } }),
    db.stageTask.findMany({
      where: { stageNo: 6, completedAt: when, workflow: live },
      select: { workflowId: true },
    }),
  ]);
  const ids = [
    ...new Set([
      ...started.map((w) => w.id),
      ...completed.map((w) => w.id),
      ...published.map((t) => t.workflowId),
    ]),
  ];
  if (ids.length === 0) return [];
  const rows = await db.workflow.findMany({
    where: { id: { in: ids } },
    select: {
      status: true,
      startedAt: true,
      completedAt: true,
      draftNo: true,
      version: { select: { code: true } },
      sop: {
        select: {
          id: true,
          code: true,
          level: true,
          warehouseId: true,
          clientId: true,
          warehouse: { select: { code: true } },
          client: { select: { code: true } },
        },
      },
      tasks: { select: { stageNo: true, status: true, startedAt: true, completedAt: true } },
      _count: {
        select: {
          events: { where: { OR: [{ action: 'RETURN' }, { toStatus: 'REWORK_REQUIRED' }] } },
        },
      },
    },
    orderBy: { startedAt: 'desc' },
  });
  return rows.map((row) => {
    const doneAt = (stageNo: number) =>
      row.tasks
        .filter((t) => t.stageNo === stageNo && t.status === 'COMPLETED' && t.completedAt)
        .map((t) => t.completedAt!.toISOString())
        .sort()
        .at(-1) ?? null;
    const stageDays: Partial<Record<number, number>> = {};
    for (const t of row.tasks) {
      if (t.status !== 'COMPLETED' || !t.startedAt || !t.completedAt) continue;
      const days = (t.completedAt.getTime() - t.startedAt.getTime()) / 86_400_000;
      stageDays[t.stageNo] = Math.round(((stageDays[t.stageNo] ?? 0) + days) * 10) / 10;
    }
    return {
      sopId: row.sop.id,
      sopCode: row.sop.code,
      level: row.sop.level,
      warehouseId: row.sop.warehouseId,
      warehouseCode: row.sop.warehouse.code,
      clientId: row.sop.clientId,
      clientCode: row.sop.client?.code ?? null,
      versionCode: row.version.code,
      status: row.status,
      startedAt: row.startedAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
      publishedAt: doneAt(6),
      addendumAt: row.sop.level === 'CLIENT' ? doneAt(7) : null,
      drafts: row.draftNo,
      returns: row._count.events,
      stageDays,
    };
  });
}

/** Active client-warehouse links of active clients, for coverage (BRS 5.7). */
export async function loadCoverageLinks(
  db: PrismaClient,
  where: Prisma.ClientWarehouseWhereInput,
): Promise<CoverageLink[]> {
  const rows = await db.clientWarehouse.findMany({
    where: { AND: [{ isActive: true, client: { isActive: true } }, where] },
    select: {
      warehouseId: true,
      clientId: true,
      warehouse: { select: { code: true } },
      client: { select: { code: true, name: true } },
    },
    orderBy: [{ warehouse: { code: 'asc' } }, { client: { code: 'asc' } }],
  });
  return rows.map((row) => ({
    warehouseId: row.warehouseId,
    warehouseCode: row.warehouse.code,
    clientId: row.clientId,
    clientCode: row.client.code,
    clientName: row.client.name,
  }));
}
