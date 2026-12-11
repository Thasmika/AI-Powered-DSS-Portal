import { describe, expect, it } from 'vitest';
import {
  addendumLagDays,
  agingBucket,
  agingCounts,
  buildWeeklySummary,
  compareSops,
  coverageRows,
  cycleDays,
  type DashSop,
  type DashStage,
  type DashVersion,
  dashboardAlerts,
  dayRange,
  firstPassRate,
  overallCoverage,
  percentOf,
  periodRange,
  slaCompliance,
  sopKpis,
  stagePipeline,
  teamWorkload,
  warehouseBars,
  warehouseCoverage,
  warehouseStageHeat,
  weeklySlot,
} from './dashboard.js';
import {
  canViewReport,
  cellText,
  exportFileName,
  REPORT_COLUMNS,
  REPORT_FILTERS,
  REPORTS,
  reportDefinition,
  toCsv,
} from './reports.js';

function stage(overrides: Partial<DashStage> = {}): DashStage {
  return {
    taskId: 1,
    stageNo: 1,
    name: 'SOP master and development',
    teamKey: 'DSS',
    status: 'IN_PROGRESS',
    assigneeId: 7,
    assigneeName: 'Test DSS Member One',
    startedAt: '2026-11-10T04:00:00.000Z',
    dueAt: '2026-11-19T04:00:00.000Z',
    sla: 'ON_TRACK',
    daysInStage: 2,
    daysOverdue: 0,
    ...overrides,
  };
}

let nextId = 1;
function sop(overrides: Partial<DashSop> = {}): DashSop {
  const id = nextId++;
  return {
    id,
    code: `WH01-C${id}`,
    title: 'Inbound',
    level: 'CLIENT',
    warehouseId: 1,
    warehouseCode: 'WH01',
    clientId: id,
    clientCode: `C${id}`,
    clientName: `Sample Client ${id} (made-up)`,
    ownerName: 'Test DSS Member One',
    mbdOwnerName: 'Test MBD Member',
    activeVersion: null,
    openVersionCode: null,
    workflowId: null,
    stage: null,
    updatedAt: '2026-11-10T04:00:00.000Z',
    ...overrides,
  };
}

function inWorkflow(s: Partial<DashStage>, extra: Partial<DashSop> = {}): DashSop {
  return sop({ workflowId: nextId, stage: stage(s), openVersionCode: 'V2', ...extra });
}

function version(overrides: Partial<DashVersion> = {}): DashVersion {
  return {
    sopId: 1,
    sopCode: 'WH01-ABC',
    level: 'CLIENT',
    warehouseId: 1,
    warehouseCode: 'WH01',
    clientId: 1,
    clientCode: 'ABC',
    versionCode: 'WH01-ABC-V2',
    status: 'COMPLETED',
    startedAt: '2026-11-01T00:00:00.000Z',
    completedAt: '2026-11-11T12:00:00.000Z',
    publishedAt: '2026-11-08T00:00:00.000Z',
    addendumAt: '2026-11-11T12:00:00.000Z',
    drafts: 1,
    returns: 0,
    stageDays: {},
    ...overrides,
  };
}

describe('periods', () => {
  // 17 Nov 2026 10:00 in Sri Lanka.
  const now = new Date('2026-11-17T04:30:00.000Z');

  it('starts month, quarter and year at Sri Lanka midnight', () => {
    expect(periodRange('month', now).from?.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(periodRange('quarter', now).from?.toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(periodRange('year', now).from?.toISOString()).toBe('2025-12-31T18:30:00.000Z');
    expect(periodRange('all', now).from).toBeNull();
    expect(periodRange('30d', now).from?.toISOString()).toBe('2026-10-18T04:30:00.000Z');
  });

  it('uses the Sri Lanka month even just after UTC midnight', () => {
    // 1 Dec 2026 01:00 in Sri Lanka is still 30 Nov in UTC.
    const early = new Date('2026-11-30T19:30:00.000Z');
    expect(periodRange('month', early).from?.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });

  it('includes the whole "to" day', () => {
    const range = dayRange('2026-11-01', '2026-11-02', now);
    expect(range.from?.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(range.to.toISOString()).toBe('2026-11-02T18:29:59.999Z');
  });
});

describe('KPIs', () => {
  it('counts the SOP overview tiles', () => {
    const sops = [
      sop({ activeVersion: { code: 'V1', effectiveAt: null, addendumPending: false } }),
      inWorkflow({ stageNo: 4, teamKey: 'MBD' }),
      inWorkflow({ stageNo: 5, teamKey: 'OPS', sla: 'OVER_SLA', daysOverdue: 2 }),
      inWorkflow({ stageNo: 2 }),
    ];
    expect(sopKpis(sops)).toEqual({
      total: 4,
      inWorkflow: 3,
      awaitingClient: 1,
      awaitingSite: 1,
      overSla: 1,
      activeCurrent: 1,
    });
  });

  it('builds the pipeline, heatmap and team workload', () => {
    const sops = [
      inWorkflow({ stageNo: 1 }),
      inWorkflow({ stageNo: 1, sla: 'OVER_SLA', assigneeName: null }),
      inWorkflow({ stageNo: 4, teamKey: 'MBD' }, { warehouseId: 2 }),
      sop(),
    ];
    const names = new Map([
      [1, 'One'],
      [4, 'Four'],
    ]);
    expect(stagePipeline(sops, names)).toEqual([
      { stageNo: 1, name: 'One', open: 2, overSla: 1 },
      { stageNo: 4, name: 'Four', open: 1, overSla: 0 },
    ]);
    const heat = warehouseStageHeat(sops, [1, 2], [1, 4]);
    expect(heat).toHaveLength(4);
    expect(heat.find((c) => c.warehouseId === 1 && c.stageNo === 1)?.count).toBe(2);
    expect(heat.find((c) => c.warehouseId === 2 && c.stageNo === 1)?.count).toBe(0);
    const dss = teamWorkload(sops).find((t) => t.teamKey === 'DSS')!;
    expect(dss.open).toBe(2);
    expect(dss.overSla).toBe(1);
    expect(dss.assignees.map((a) => a.name).sort()).toEqual([
      'Not assigned',
      'Test DSS Member One',
    ]);
  });

  it('splits warehouse bars into completed, in progress and over SLA', () => {
    const sops = [inWorkflow({}), inWorkflow({ sla: 'OVER_SLA' }), sop()];
    const bars = warehouseBars(sops, [version()], [{ id: 1, code: 'WH01' }]);
    expect(bars).toEqual([
      { warehouseId: 1, code: 'WH01', completed: 1, inProgress: 1, overSla: 1 },
    ]);
  });

  it('computes cycle time, compliance, first-pass rate and addendum lag', () => {
    expect(cycleDays(version())).toBe(10.5);
    expect(cycleDays(version({ status: 'IN_PROGRESS', completedAt: null }))).toBeNull();
    expect(addendumLagDays(version())).toBe(3.5);
    expect(addendumLagDays(version({ addendumAt: null }))).toBeNull();

    const done = [true, true, false].map((onTime) => ({ onTime }));
    expect(slaCompliance(done as never)).toEqual({ part: 2, whole: 3, percent: 67 });
    expect(slaCompliance([])).toEqual({ part: 0, whole: 0, percent: null });

    const range = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-30T00:00:00Z') };
    const versions = [
      version(),
      version({ drafts: 2 }),
      version({ returns: 1 }),
      version({ publishedAt: null }),
      version({ publishedAt: '2026-10-01T00:00:00Z' }),
    ];
    expect(firstPassRate(versions, range)).toEqual({ part: 1, whole: 3, percent: 33 });
  });

  it('groups aging as 0-3, 4-7, 8-14 and 15+', () => {
    expect([0, 3, 4, 7, 8, 14, 15, 90].map(agingBucket)).toEqual([
      '0-3',
      '0-3',
      '4-7',
      '4-7',
      '8-14',
      '8-14',
      '15+',
      '15+',
    ]);
    const counts = agingCounts([
      inWorkflow({ daysInStage: 9 }),
      inWorkflow({ daysInStage: 1 }),
      sop(),
    ]);
    expect(counts).toEqual({ '0-3': 1, '4-7': 0, '8-14': 1, '15+': 0 });
  });

  it('rounds percentages and leaves them empty without a base', () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(0, 0)).toBeNull();
  });
});

describe('coverage', () => {
  const active = { code: 'V1', effectiveAt: null, addendumPending: false };
  const links = [
    { warehouseId: 1, warehouseCode: 'WH01', clientId: 10, clientCode: 'A', clientName: 'A' },
    { warehouseId: 2, warehouseCode: 'WH02', clientId: 10, clientCode: 'A', clientName: 'A' },
    { warehouseId: 1, warehouseCode: 'WH01', clientId: 11, clientCode: 'B', clientName: 'B' },
  ];
  const sops = [
    sop({ warehouseId: 1, clientId: 10, activeVersion: active }),
    sop({ warehouseId: 1, clientId: 11 }),
    sop({ warehouseId: 1, clientId: null, level: 'WAREHOUSE', activeVersion: active }),
  ];

  it('marks each client-warehouse link covered when its SOP has an Active version', () => {
    const rows = coverageRows(links, sops);
    expect(rows.map((r) => r.covered)).toEqual([true, false, false]);
    expect(rows[2]?.sop?.clientId).toBe(11);
  });

  it('counts a client once overall and each link per warehouse', () => {
    const rows = coverageRows(links, sops);
    expect(overallCoverage(rows)).toEqual({ part: 1, whole: 2, percent: 50 });
    expect(warehouseCoverage(rows, 1)).toEqual({ part: 1, whole: 2, percent: 50 });
    expect(warehouseCoverage(rows, 2)).toEqual({ part: 0, whole: 1, percent: 0 });
  });
});

describe('alerts', () => {
  const input = {
    escalationDays: 5,
    longWaitingDays: 3,
    published: 0,
    compliance: { part: 0, whole: 0, percent: null },
    periodLabel: 'This month',
  };

  it('puts escalated items first, then long waiting and overdue, most overdue first', () => {
    const alerts = dashboardAlerts(
      [
        inWorkflow({ sla: 'OVER_SLA', daysOverdue: 1 }, { code: 'WH01-ONE' }),
        inWorkflow({ sla: 'OVER_SLA', daysOverdue: 6 }, { code: 'WH01-SIX' }),
        inWorkflow({ sla: 'OVER_SLA', daysOverdue: 4 }, { code: 'WH01-FOUR' }),
        inWorkflow({ sla: 'DUE_SOON' }),
      ],
      input,
    );
    expect(alerts.map((a) => [a.severity, a.title])).toEqual([
      ['CRITICAL', 'WH01-SIX: escalated'],
      ['WARNING', 'WH01-FOUR: long waiting'],
      ['WARNING', 'WH01-ONE: overdue'],
    ]);
  });

  it('adds the notable positives', () => {
    const alerts = dashboardAlerts([inWorkflow({})], {
      ...input,
      published: 2,
      compliance: { part: 19, whole: 20, percent: 95 },
    });
    expect(alerts.map((a) => a.title)).toEqual([
      '2 new versions became Active',
      'SLA compliance 95%',
      'No stage is over SLA',
    ]);
    expect(alerts.every((a) => a.severity === 'POSITIVE')).toBe(true);
  });
});

describe('weekly summary and schedule', () => {
  it('summarises the last seven days', () => {
    const now = new Date('2026-11-16T02:30:00.000Z');
    const summary = buildWeeklySummary({
      sops: [inWorkflow({ sla: 'OVER_SLA', daysOverdue: 2 }), sop()],
      done: [],
      versions: [version({ publishedAt: '2026-11-12T00:00:00.000Z' })],
      warehouses: [{ id: 1, code: 'WH01' }],
      scopeLabel: 'All warehouses',
      now,
    });
    expect(summary.weekEnding).toBe('2026-11-16');
    expect(summary.headline.find((h) => h.label === 'New versions Active this week')?.value).toBe(
      '1',
    );
    expect(summary.warehouses).toEqual([{ code: 'WH01', open: 1, overSla: 1, published: 1 }]);
    expect(summary.overdue).toHaveLength(1);
  });

  it('finds the latest Monday 08:00 Sri Lanka time at or before now', () => {
    // Tuesday 17 Nov 2026 10:00 in Sri Lanka: the slot is Monday 16 Nov 08:00.
    const slot = weeklySlot(new Date('2026-11-17T04:30:00.000Z'), 1, 8);
    expect(slot.runAt.toISOString()).toBe('2026-11-16T02:30:00.000Z');
    expect(slot.weekEnding).toBe('2026-11-16');
    expect(slot.dedupeKey).toBe('reports.weekly:2026-11-16');
  });

  it('goes back a week when today is the day but the hour has not come', () => {
    // Monday 16 Nov 2026 07:00 in Sri Lanka.
    const slot = weeklySlot(new Date('2026-11-16T01:30:00.000Z'), 1, 8);
    expect(slot.weekEnding).toBe('2026-11-09');
  });

  it('handles a Sunday slot', () => {
    const slot = weeklySlot(new Date('2026-11-17T04:30:00.000Z'), 7, 18);
    expect(slot.weekEnding).toBe('2026-11-15');
  });
});

describe('reports', () => {
  it('has columns and filters for all 17 reports', () => {
    expect(REPORTS).toHaveLength(17);
    for (const report of REPORTS) {
      expect(REPORT_COLUMNS[report.key]?.length, report.key).toBeGreaterThan(0);
      expect(REPORT_FILTERS[report.key], report.key).toBeDefined();
    }
  });

  it('lets anyone view operational reports, but administration ones need the right', () => {
    expect(canViewReport(reportDefinition('oversla')!, [])).toBe(true);
    expect(canViewReport(reportDefinition('audit')!, [])).toBe(false);
    expect(canViewReport(reportDefinition('audit')!, ['audit'])).toBe(true);
  });

  it('writes cells in Sri Lanka time and words', () => {
    expect(cellText({ type: 'datetime' }, '2026-11-16T20:00:00.000Z')).toBe('2026-11-17 01:30');
    expect(cellText({ type: 'date' }, '2026-11-16T20:00:00.000Z')).toBe('2026-11-17');
    expect(cellText({ type: 'boolean' }, false)).toBe('No');
    expect(cellText({}, null)).toBe('');
  });

  it('quotes CSV fields and neutralises formulas', () => {
    const csv = toCsv(
      [
        { key: 'a', label: 'Name, full' },
        { key: 'n', label: 'Days', type: 'number' },
      ],
      [
        { a: '=HYPERLINK("x")', n: -3 },
        { a: 'Line\nbreak', n: null },
      ],
    );
    expect(csv).toBe('"Name, full",Days\r\n"\'=HYPERLINK(""x"")",-3\r\n"Line\nbreak",\r\n');
  });

  it('makes a safe file name', () => {
    const name = exportFileName(
      reportDefinition('mytasks')!,
      'csv',
      new Date('2026-11-17T04:30:00Z'),
    );
    expect(name).toBe('My Tasks - team queue 2026-11-17.csv');
  });

  it('keeps SOP order overdue first', () => {
    const list = [
      sop({ code: 'B' }),
      inWorkflow({ sla: 'OVER_SLA', daysOverdue: 1 }, { code: 'Z' }),
    ];
    expect(list.sort(compareSops).map((s) => s.code)).toEqual(['Z', 'B']);
  });
});
