import { z } from 'zod';
import { COLOMBO_OFFSET_MINUTES, dateKeyOf } from './sla-calendar.js';
import type { SopLevel } from './sop.js';
import type { TaskView } from './tasks.js';
import { STAGE_TEAMS, type StageTeam } from './workflow/definitions.js';
import type { SlaIndicator, StageStatus, WorkflowStatus } from './workflow/machine.js';

/**
 * Dashboards (Step 9, BRS section 4, 5.6 and 5.7). The API loads the records below within the
 * caller's scope; everything counted or grouped from them is a pure function in this file, so
 * the home page, the SOP pages, the reports and the weekly PDF all use the same definitions.
 */

const DAY_MS = 86_400_000;
const OFFSET_MS = COLOMBO_OFFSET_MINUTES * 60_000;

// ---------------------------------------------------------------------------
// Periods and date ranges (Sri Lanka calendar days)
// ---------------------------------------------------------------------------

export const PERIODS = ['month', '30d', 'quarter', 'year', 'all'] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABELS: Record<Period, string> = {
  month: 'This month',
  '30d': 'Last 30 days',
  quarter: 'This quarter',
  year: 'This year',
  all: 'All time',
};

export interface DateRange {
  /** Empty means "from the beginning". */
  from: Date | null;
  to: Date;
}

/** The current Sri Lanka month, quarter or year up to now, the last 30 days, or all time. */
export function periodRange(period: Period, now: Date): DateRange {
  if (period === 'all') return { from: null, to: now };
  if (period === '30d') return { from: new Date(now.getTime() - 30 * DAY_MS), to: now };
  const local = new Date(now.getTime() + OFFSET_MS);
  const month = local.getUTCMonth();
  const first = period === 'month' ? month : period === 'quarter' ? month - (month % 3) : 0;
  return { from: new Date(Date.UTC(local.getUTCFullYear(), first, 1) - OFFSET_MS), to: now };
}

/** Start of a Sri Lanka calendar day given as YYYY-MM-DD. */
export function colomboDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

/** A from and to date filter as a range; "to" includes the whole of that day. */
export function dayRange(from: string | undefined, to: string | undefined, now: Date): DateRange {
  return {
    from: from ? colomboDayStart(from) : null,
    to: to ? new Date(colomboDayStart(to).getTime() + DAY_MS - 1) : now,
  };
}

export function inRange(value: string | Date | null, range: DateRange): boolean {
  if (!value) return false;
  const time = new Date(value).getTime();
  return (range.from === null || time >= range.from.getTime()) && time <= range.to.getTime();
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

function oneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Calendar days between two moments, to one decimal (cycle time and addendum lag). */
export function daysBetween(start: string | Date, end: string | Date): number {
  return oneDecimal((new Date(end).getTime() - new Date(start).getTime()) / DAY_MS);
}

/** Whole calendar days since a moment, never below 0 (days in stage). */
export function wholeDaysSince(start: string | Date | null, now: Date): number {
  if (!start) return 0;
  return Math.max(0, Math.floor((now.getTime() - new Date(start).getTime()) / DAY_MS));
}

export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return oneDecimal(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/** A share as a whole percent; empty when there is nothing to divide by. */
export function percentOf(part: number, whole: number): number | null {
  if (whole === 0) return null;
  return Math.round((part / whole) * 100);
}

// ---------------------------------------------------------------------------
// The records the dashboards count (loaded by the API within the caller's scope)
// ---------------------------------------------------------------------------

/** The current open stage of a running workflow. */
export interface DashStage {
  taskId: number;
  stageNo: number;
  name: string;
  teamKey: StageTeam;
  status: StageStatus;
  assigneeId: number | null;
  assigneeName: string | null;
  startedAt: string | null;
  dueAt: string | null;
  sla: SlaIndicator | null;
  /** Calendar days since the stage started (the aging buckets). */
  daysInStage: number;
  /** SLA days past the due date, rounded down; 0 when not overdue. */
  daysOverdue: number;
}

/** One SOP with where its work is now (FR-SOP-22). */
export interface DashSop {
  id: number;
  code: string;
  title: string;
  level: SopLevel;
  warehouseId: number;
  warehouseCode: string;
  clientId: number | null;
  clientCode: string | null;
  clientName: string | null;
  ownerName: string;
  mbdOwnerName: string | null;
  activeVersion: { code: string; effectiveAt: string | null; addendumPending: boolean } | null;
  openVersionCode: string | null;
  /** The running workflow, if any. */
  workflowId: number | null;
  stage: DashStage | null;
  updatedAt: string;
}

/** A completed stage, for SLA compliance (BRS 5.7). */
export interface DashDoneStage {
  sopId: number;
  sopCode: string;
  warehouseId: number;
  warehouseCode: string;
  clientCode: string | null;
  versionCode: string;
  stageNo: number;
  stageName: string;
  teamKey: StageTeam;
  assigneeName: string | null;
  startedAt: string | null;
  dueAt: string | null;
  completedAt: string;
  /** Completed by the due date (the due date already allows for holds). */
  onTime: boolean;
}

/** One workflow run (one version), for cycle time, first-pass rate and addendum lag. */
export interface DashVersion {
  sopId: number;
  sopCode: string;
  level: SopLevel;
  warehouseId: number;
  warehouseCode: string;
  clientId: number | null;
  clientCode: string | null;
  versionCode: string;
  status: WorkflowStatus;
  startedAt: string;
  completedAt: string | null;
  /** When stage 6 completed: the version became Active. */
  publishedAt: string | null;
  /** When stage 7 completed (client SOPs only). */
  addendumAt: string | null;
  /** Drafts used; more than 1 means the SOP went back to stage 1 (BR-07). */
  drafts: number;
  /** Returns to an earlier stage. */
  returns: number;
  /** Calendar days spent in each stage, summed over drafts, for completed stages. */
  stageDays: Partial<Record<number, number>>;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

const id = z.coerce.number().int().positive();
const day = z.iso.date({ message: 'Use the format YYYY-MM-DD' });

/** BRS 4 element 1: warehouse, period and module, kept for the session by the web app. */
export const homeQuerySchema = z.strictObject({
  period: z.enum(PERIODS).default('month'),
  warehouseId: id.optional(),
  module: z.string().trim().max(50).optional(),
});
export type HomeQuery = z.infer<typeof homeQuerySchema>;

/** Where an SOP's work is, for the "status" filter and drill-down links. */
export const SOP_STATES = [
  'IN_WORKFLOW',
  'OVER_SLA',
  'DUE_SOON',
  'AWAITING_INPUT',
  'ON_HOLD',
  'NOT_IN_WORKFLOW',
] as const;
export type SopState = (typeof SOP_STATES)[number];

export const SOP_STATE_LABELS: Record<SopState, string> = {
  IN_WORKFLOW: 'In workflow',
  OVER_SLA: 'Over SLA',
  DUE_SOON: 'Due soon',
  AWAITING_INPUT: 'Awaiting input',
  ON_HOLD: 'On hold',
  NOT_IN_WORKFLOW: 'Not in a workflow',
};

export function matchesState(sop: DashSop, state: SopState): boolean {
  switch (state) {
    case 'IN_WORKFLOW':
      return sop.workflowId !== null;
    case 'NOT_IN_WORKFLOW':
      return sop.workflowId === null;
    case 'OVER_SLA':
      return sop.stage?.sla === 'OVER_SLA';
    case 'DUE_SOON':
      return sop.stage?.sla === 'DUE_SOON';
    case 'AWAITING_INPUT':
    case 'ON_HOLD':
      return sop.stage?.status === state;
  }
}

/** BRS 5.6 element 1: warehouse, client, team, status and date range (last change). */
export const sopDashboardQuerySchema = z.strictObject({
  warehouseId: id.optional(),
  clientId: id.optional(),
  teamKey: z.enum(STAGE_TEAMS).optional(),
  state: z.enum(SOP_STATES).optional(),
  from: day.optional(),
  to: day.optional(),
});
export type SopDashboardQuery = z.infer<typeof sopDashboardQuerySchema>;

export function filterSops(sops: readonly DashSop[], q: SopDashboardQuery, now: Date): DashSop[] {
  const range = q.from || q.to ? dayRange(q.from, q.to, now) : null;
  return sops.filter(
    (s) =>
      (!q.warehouseId || s.warehouseId === q.warehouseId) &&
      (!q.clientId || s.clientId === q.clientId) &&
      (!q.teamKey || s.stage?.teamKey === q.teamKey) &&
      (!q.state || matchesState(s, q.state)) &&
      (!range || inRange(s.updatedAt, range)),
  );
}

// ---------------------------------------------------------------------------
// KPIs and chart data (BRS 5.6 and 5.7)
// ---------------------------------------------------------------------------

export interface SopKpis {
  total: number;
  inWorkflow: number;
  /** Stage 4, client confirmation (MBD). */
  awaitingClient: number;
  /** Stage 5, site acknowledgement (OPS). */
  awaitingSite: number;
  overSla: number;
  /** SOPs with an Active version. */
  activeCurrent: number;
}

export function sopKpis(sops: readonly DashSop[]): SopKpis {
  return {
    total: sops.length,
    inWorkflow: sops.filter((s) => s.workflowId !== null).length,
    awaitingClient: sops.filter((s) => s.stage?.stageNo === 4).length,
    awaitingSite: sops.filter((s) => s.stage?.stageNo === 5).length,
    overSla: sops.filter((s) => s.stage?.sla === 'OVER_SLA').length,
    activeCurrent: sops.filter((s) => s.activeVersion !== null).length,
  };
}

export interface PipelineBar {
  stageNo: number;
  name: string;
  open: number;
  overSla: number;
}

/** BRS 5.6 element 3: open SOPs at each of stages 1 to 7. */
export function stagePipeline(
  sops: readonly DashSop[],
  stageNames: ReadonlyMap<number, string>,
): PipelineBar[] {
  return [...stageNames.entries()]
    .sort(([a], [b]) => a - b)
    .map(([stageNo, name]) => {
      const here = sops.filter((s) => s.stage?.stageNo === stageNo);
      return {
        stageNo,
        name,
        open: here.length,
        overSla: here.filter((s) => s.stage?.sla === 'OVER_SLA').length,
      };
    });
}

export interface HeatCell {
  warehouseId: number;
  stageNo: number;
  count: number;
}

/** BRS 5.6 element 4: open SOPs per warehouse and stage, every cell present. */
export function warehouseStageHeat(
  sops: readonly DashSop[],
  warehouseIds: readonly number[],
  stageNos: readonly number[],
): HeatCell[] {
  const counts = new Map<string, number>();
  for (const s of sops) {
    if (!s.stage) continue;
    const key = `${s.warehouseId}:${s.stage.stageNo}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return warehouseIds.flatMap((warehouseId) =>
    stageNos.map((stageNo) => ({
      warehouseId,
      stageNo,
      count: counts.get(`${warehouseId}:${stageNo}`) ?? 0,
    })),
  );
}

export const NOT_ASSIGNED = 'Not assigned';

export interface TeamLoad {
  teamKey: StageTeam;
  open: number;
  overSla: number;
  assignees: { name: string; open: number }[];
}

/** BRS 5.6 element 5 and 5.7 "Pending by team": open stages per team and per assignee. */
export function teamWorkload(sops: readonly DashSop[]): TeamLoad[] {
  return STAGE_TEAMS.map((teamKey) => {
    const here = sops.filter((s) => s.stage?.teamKey === teamKey);
    const byPerson = new Map<string, number>();
    for (const s of here) {
      const name = s.stage?.assigneeName ?? NOT_ASSIGNED;
      byPerson.set(name, (byPerson.get(name) ?? 0) + 1);
    }
    return {
      teamKey,
      open: here.length,
      overSla: here.filter((s) => s.stage?.sla === 'OVER_SLA').length,
      assignees: [...byPerson.entries()]
        .map(([name, open]) => ({ name, open }))
        .sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)),
    };
  });
}

export interface WarehouseBar {
  warehouseId: number;
  code: string;
  completed: number;
  inProgress: number;
  overSla: number;
}

/** BRS 4 element 3: per warehouse, versions completed in the period and open work by SLA. */
export function warehouseBars(
  sops: readonly DashSop[],
  completed: readonly DashVersion[],
  warehouses: readonly { id: number; code: string }[],
): WarehouseBar[] {
  return warehouses.map((w) => {
    const open = sops.filter((s) => s.warehouseId === w.id && s.workflowId !== null);
    const over = open.filter((s) => s.stage?.sla === 'OVER_SLA').length;
    return {
      warehouseId: w.id,
      code: w.code,
      completed: completed.filter((v) => v.warehouseId === w.id).length,
      inProgress: open.length - over,
      overSla: over,
    };
  });
}

/** Workflows that completed inside the range. */
export function completedIn(versions: readonly DashVersion[], range: DateRange): DashVersion[] {
  return versions.filter((v) => v.status === 'COMPLETED' && inRange(v.completedAt, range));
}

/** BRS 5.7 cycle time: stage 1 start to the last stage's completion, per version. */
export function cycleDays(version: DashVersion): number | null {
  if (version.status !== 'COMPLETED' || !version.completedAt) return null;
  return daysBetween(version.startedAt, version.completedAt);
}

export interface Rate {
  part: number;
  whole: number;
  percent: number | null;
}

function rate(part: number, whole: number): Rate {
  return { part, whole, percent: percentOf(part, whole) };
}

/** BRS 5.7 SLA compliance: stages completed within SLA, divided by stages completed. */
export function slaCompliance(done: readonly DashDoneStage[]): Rate {
  return rate(done.filter((d) => d.onTime).length, done.length);
}

/** A version reaching stage 6 with no rework: one draft and no returns. */
export function isFirstPass(version: DashVersion): boolean {
  return version.drafts === 1 && version.returns === 0;
}

/** BRS 5.7 first-pass rate, over versions that reached stage 6 (published) in the range. */
export function firstPassRate(versions: readonly DashVersion[], range: DateRange): Rate {
  const reached = versions.filter((v) => inRange(v.publishedAt, range));
  return rate(reached.filter(isFirstPass).length, reached.length);
}

/** BRS 5.7 addendum lag: stage 6 completion to stage 7 completion; empty while pending. */
export function addendumLagDays(version: DashVersion): number | null {
  if (!version.publishedAt || !version.addendumAt) return null;
  return daysBetween(version.publishedAt, version.addendumAt);
}

export const AGING_BUCKETS = ['0-3', '4-7', '8-14', '15+'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** BRS 5.7 aging: open stages grouped by days in stage. */
export function agingBucket(days: number): AgingBucket {
  if (days <= 3) return '0-3';
  if (days <= 7) return '4-7';
  if (days <= 14) return '8-14';
  return '15+';
}

export function agingCounts(sops: readonly DashSop[]): Record<AgingBucket, number> {
  const counts: Record<AgingBucket, number> = { '0-3': 0, '4-7': 0, '8-14': 0, '15+': 0 };
  for (const s of sops) if (s.stage) counts[agingBucket(s.stage.daysInStage)]++;
  return counts;
}

/** An active client-warehouse link, for coverage. */
export interface CoverageLink {
  warehouseId: number;
  warehouseCode: string;
  clientId: number;
  clientCode: string;
  clientName: string;
}

export interface CoverageRow extends CoverageLink {
  sop: DashSop | null;
  covered: boolean;
}

/** BRS 5.7 coverage, per active client-warehouse link: does its client SOP have an Active version? */
export function coverageRows(
  links: readonly CoverageLink[],
  sops: readonly DashSop[],
): CoverageRow[] {
  const bySlot = new Map(
    sops.filter((s) => s.clientId !== null).map((s) => [`${s.warehouseId}:${s.clientId}`, s]),
  );
  return links.map((link) => {
    const sop = bySlot.get(`${link.warehouseId}:${link.clientId}`) ?? null;
    return { ...link, sop, covered: sop?.activeVersion != null };
  });
}

/** Overall coverage: clients with at least one Active SOP, divided by the clients served. */
export function overallCoverage(rows: readonly CoverageRow[]): Rate {
  const clients = new Map<number, boolean>();
  for (const row of rows)
    clients.set(row.clientId, (clients.get(row.clientId) ?? false) || row.covered);
  return rate([...clients.values()].filter(Boolean).length, clients.size);
}

export function warehouseCoverage(rows: readonly CoverageRow[], warehouseId: number): Rate {
  const here = rows.filter((r) => r.warehouseId === warehouseId);
  return rate(here.filter((r) => r.covered).length, here.length);
}

// ---------------------------------------------------------------------------
// Alerts (BRS 4 element 5, 5.6 "SLA alerts")
// ---------------------------------------------------------------------------

export const ALERT_SEVERITIES = ['CRITICAL', 'WARNING', 'POSITIVE'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const ALERT_SEVERITY_LABELS: Record<AlertSeverity, string> = {
  CRITICAL: 'Escalated',
  WARNING: 'Attention',
  POSITIVE: 'Good news',
};

export interface DashAlert {
  severity: AlertSeverity;
  title: string;
  detail: string;
  link: string;
}

export interface AlertInput {
  escalationDays: number;
  longWaitingDays: number;
  /** Versions that became Active in the period. */
  published: number;
  compliance: Rate;
  periodLabel: string;
}

const ALERT_ORDER: Record<AlertSeverity, number> = { CRITICAL: 0, WARNING: 1, POSITIVE: 2 };

function days(n: number): string {
  return `${n} SLA day${n === 1 ? '' : 's'}`;
}

/**
 * Overdue and long-waiting stages, most overdue first, then the notable positives.
 * Escalated means past the escalation threshold (C-10); long waiting past its own threshold.
 */
export function dashboardAlerts(sops: readonly DashSop[], input: AlertInput): DashAlert[] {
  const alerts: (DashAlert & { order: number })[] = [];
  for (const s of sops) {
    const stage = s.stage;
    if (!stage || stage.sla !== 'OVER_SLA') continue;
    const where = `stage ${stage.stageNo} ${stage.name} (${stage.teamKey}), ${stage.assigneeName ?? NOT_ASSIGNED}`;
    const severity: AlertSeverity =
      stage.daysOverdue >= input.escalationDays ? 'CRITICAL' : 'WARNING';
    const kind =
      stage.daysOverdue >= input.escalationDays
        ? 'escalated'
        : stage.daysOverdue >= input.longWaitingDays
          ? 'long waiting'
          : 'overdue';
    alerts.push({
      severity,
      title: `${s.code}: ${kind}`,
      detail: `${stage.daysOverdue > 0 ? `${days(stage.daysOverdue)} over` : 'Past due'} at ${where}`,
      link: `/sops/${s.id}`,
      order: -stage.daysOverdue,
    });
  }
  const open = sops.filter((s) => s.workflowId !== null).length;
  const late = alerts.length;
  if (input.published > 0) {
    alerts.push({
      severity: 'POSITIVE',
      title: `${input.published} new version${input.published === 1 ? '' : 's'} became Active`,
      detail: input.periodLabel,
      link: '/reports/cycle',
      order: 0,
    });
  }
  if (input.compliance.percent !== null && input.compliance.percent >= 90) {
    alerts.push({
      severity: 'POSITIVE',
      title: `SLA compliance ${input.compliance.percent}%`,
      detail: `${input.compliance.part} of ${input.compliance.whole} stages on time, ${input.periodLabel.toLowerCase()}`,
      link: '/reports/slacomp',
      order: 1,
    });
  }
  if (open > 0 && late === 0) {
    alerts.push({
      severity: 'POSITIVE',
      title: 'No stage is over SLA',
      detail: `${open} SOP${open === 1 ? '' : 's'} in workflow, all on time`,
      link: '/reports/register?state=IN_WORKFLOW',
      order: 2,
    });
  }
  return alerts
    .sort((a, b) => ALERT_ORDER[a.severity] - ALERT_ORDER[b.severity] || a.order - b.order)
    .map(({ order: _order, ...alert }) => alert);
}

// ---------------------------------------------------------------------------
// Page views returned by /dashboard
// ---------------------------------------------------------------------------

export interface ModuleHealth {
  key: string;
  name: string;
  open: number;
  completed: number;
  /** Completed in the period, divided by completed plus still open. */
  completionPercent: number | null;
  link: string | null;
}

export interface HomeView {
  period: Period;
  periodLabel: string;
  warehouseId: number | null;
  module: string | null;
  kpis: { openItems: number; overSla: number; completed: number; avgCycleDays: number | null };
  byWarehouse: WarehouseBar[];
  byTeam: { teamKey: string; open: number }[];
  alerts: DashAlert[];
  myTasks: TaskView[];
  myTasksTotal: number;
  modules: ModuleHealth[];
}

export interface HeatmapView {
  warehouses: { id: number; code: string }[];
  stages: { stageNo: number; name: string }[];
  cells: HeatCell[];
}

export interface SopDashboardView {
  kpis: SopKpis;
  pipeline: PipelineBar[];
  heat: HeatmapView;
  teams: TeamLoad[];
  alerts: DashAlert[];
  /** The register table, overdue first; at most REGISTER_PREVIEW_ROWS rows. */
  register: DashSop[];
  registerTotal: number;
}

export const REGISTER_PREVIEW_ROWS = 200;

/** Overdue first (most overdue on top), then in workflow, then by SOP ID. */
export function compareSops(a: DashSop, b: DashSop): number {
  const over = (s: DashSop) => (s.stage?.sla === 'OVER_SLA' ? 1 : 0);
  if (over(a) !== over(b)) return over(b) - over(a);
  const late = (s: DashSop) => s.stage?.daysOverdue ?? 0;
  if (late(a) !== late(b)) return late(b) - late(a);
  const busy = (s: DashSop) => (s.workflowId !== null ? 1 : 0);
  if (busy(a) !== busy(b)) return busy(b) - busy(a);
  return a.code.localeCompare(b.code);
}

export interface WarehouseDashboardView {
  warehouse: { id: number; code: string; name: string; siteHead: string | null };
  kpis: SopKpis & { coverage: Rate };
  /** One row per active client of the warehouse, with its SOP if registered. */
  clients: CoverageRow[];
  general: DashSop | null;
  /** SOPs waiting at stage 5 for the Site Head. */
  acknowledgements: DashSop[];
}

export interface ClientVersionView {
  code: string;
  versionNo: number;
  documentStatus: string;
  effectiveAt: string | null;
  addendumPending: boolean;
  supersededBy: string | null;
}

export interface ClientDashboardView {
  client: { id: number; code: string; name: string; mbdOwner: string | null };
  sops: { sop: DashSop; versions: ClientVersionView[] }[];
  history: { occurredAt: string; actor: string | null; action: string; sopCode: string }[];
}

// ---------------------------------------------------------------------------
// Weekly management summary (the weekly PDF)
// ---------------------------------------------------------------------------

export interface WeeklySummary {
  scopeLabel: string;
  /** YYYY-MM-DD, Sri Lanka day the week ends on. */
  weekEnding: string;
  from: string;
  to: string;
  headline: { label: string; value: string }[];
  warehouses: { code: string; open: number; overSla: number; published: number }[];
  overdue: {
    sopCode: string;
    stage: string;
    team: string;
    assignee: string;
    daysOverdue: number;
  }[];
}

export const WEEKLY_OVERDUE_ROWS = 15;

export function buildWeeklySummary(input: {
  sops: readonly DashSop[];
  done: readonly DashDoneStage[];
  versions: readonly DashVersion[];
  warehouses: readonly { id: number; code: string }[];
  scopeLabel: string;
  now: Date;
}): WeeklySummary {
  const range: DateRange = { from: new Date(input.now.getTime() - 7 * DAY_MS), to: input.now };
  const kpis = sopKpis(input.sops);
  const published = input.versions.filter((v) => inRange(v.publishedAt, range));
  const started = input.versions.filter((v) => inRange(v.startedAt, range));
  const done = input.done.filter((d) => inRange(d.completedAt, range));
  const compliance = slaCompliance(done);
  const addendum = input.sops.filter((s) => s.activeVersion?.addendumPending).length;
  return {
    scopeLabel: input.scopeLabel,
    weekEnding: dateKeyOf(input.now),
    from: range.from!.toISOString(),
    to: range.to.toISOString(),
    headline: [
      { label: 'SOPs registered', value: String(kpis.total) },
      { label: 'SOPs with an Active version', value: String(kpis.activeCurrent) },
      { label: 'In workflow', value: String(kpis.inWorkflow) },
      { label: 'Open stages over SLA', value: String(kpis.overSla) },
      { label: 'Workflows started this week', value: String(started.length) },
      { label: 'New versions Active this week', value: String(published.length) },
      { label: 'Stages completed this week', value: String(done.length) },
      {
        label: 'SLA compliance this week',
        value: compliance.percent === null ? 'No stages completed' : `${compliance.percent}%`,
      },
      { label: 'Addendum pending', value: String(addendum) },
    ],
    warehouses: input.warehouses.map((w) => {
      const open = input.sops.filter((s) => s.warehouseId === w.id && s.workflowId !== null);
      return {
        code: w.code,
        open: open.length,
        overSla: open.filter((s) => s.stage?.sla === 'OVER_SLA').length,
        published: published.filter((v) => v.warehouseId === w.id).length,
      };
    }),
    overdue: input.sops
      .filter((s) => s.stage?.sla === 'OVER_SLA')
      .sort(compareSops)
      .slice(0, WEEKLY_OVERDUE_ROWS)
      .map((s) => ({
        sopCode: s.code,
        stage: `${s.stage!.stageNo}. ${s.stage!.name}`,
        team: s.stage!.teamKey,
        assignee: s.stage!.assigneeName ?? NOT_ASSIGNED,
        daysOverdue: s.stage!.daysOverdue,
      })),
  };
}

// ---------------------------------------------------------------------------
// Weekly schedule (settings reports.weeklyDay and reports.weeklyHour)
// ---------------------------------------------------------------------------

/**
 * The latest weekly run at or before now: day 1 is Monday, 7 is Sunday, at the hour in
 * Sri Lanka time. The day it falls on names the report, one per week.
 */
export function weeklySlot(
  now: Date,
  weekday: number,
  hour: number,
): { runAt: Date; weekEnding: string; dedupeKey: string } {
  const local = now.getTime() + OFFSET_MS;
  const todayStart = Math.floor(local / DAY_MS) * DAY_MS;
  const today = ((new Date(todayStart).getUTCDay() + 6) % 7) + 1;
  let slot = todayStart - ((today - weekday + 7) % 7) * DAY_MS + hour * 3_600_000;
  if (slot > local) slot -= 7 * DAY_MS;
  const runAt = new Date(slot - OFFSET_MS);
  const weekEnding = dateKeyOf(runAt);
  return { runAt, weekEnding, dedupeKey: `reports.weekly:${weekEnding}` };
}
