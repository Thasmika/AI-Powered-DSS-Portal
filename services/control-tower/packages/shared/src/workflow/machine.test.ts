import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  DEFAULT_WORKFLOW_DEFINITIONS,
  definitionProblems,
  type StageTeam,
  WORKFLOW_KEYS,
  type WorkflowSnapshot,
} from './definitions.js';
import {
  type Actor,
  applyAction,
  availableActions,
  type MachineContext,
  type MachineResult,
  slaIndicator,
  stageTeamsFor,
  startWorkflow,
  reviewGuard,
  type WorkflowAction,
  type WorkflowState,
} from './machine.js';
import { checkStageDetails, type StageDetails } from './stage-details.js';

const OWNER = 11;
const MBD = 22;
const SITE_HEAD = 33;
const MANAGER = 44;

const people: Record<string, Actor> = {
  owner: { userId: OWNER, teams: ['DSS'], isManager: false, isSopOwner: true },
  dss: { userId: 12, teams: ['DSS'], isManager: false, isSopOwner: false },
  mbd: { userId: MBD, teams: ['MBD'], isManager: false, isSopOwner: false },
  siteHead: { userId: SITE_HEAD, teams: ['OPS'], isManager: false, isSopOwner: false },
  manager: { userId: MANAGER, teams: ['DSS'], isManager: true, isSopOwner: false },
  viewer: { userId: 55, teams: [], isManager: false, isSopOwner: false },
};

function snapshotFor(key: 'SOP_CLIENT' | 'SOP_GENERAL', awaitingCounts = false): WorkflowSnapshot {
  const definition = DEFAULT_WORKFLOW_DEFINITIONS.find((d) => d.key === key)!;
  return buildSnapshot({ key, version: 1, stages: definition.stages }, awaitingCounts);
}

/** Monday 1 March 2027, 10:00 in Sri Lanka. */
const MONDAY = new Date('2027-03-01T04:30:00Z');

/** Everything uploaded and one reviewer who has responded, unless a test says otherwise. */
const FACTS: MachineContext['facts'] = {
  draftHasDocument: true,
  evidenceStages: [2, 4, 7],
  reviews: { nominated: 1, responded: 1, actorIsReviewer: false },
};

/** The fields each result records (stage-details.ts), filled in when a test does not give them. */
const DETAILS: Record<string, StageDetails> = {
  ALIGNED: { agreementReference: 'Clause 4.2' },
  DEVIATION: { agreementReference: 'Clause 4.2' },
  CONFIRMED: { sentOn: '2027-02-22', respondedOn: '2027-02-26' },
  CHANGES_REQUESTED: { sentOn: '2027-02-22', respondedOn: '2027-02-26' },
  ACKNOWLEDGED: { acknowledgedName: 'Kamal Perera', acknowledgedOn: '2027-03-01' },
  ADDENDUM_UPDATED: { addendumReference: 'ADD-12', addendumDate: '2027-03-01' },
};

function contextOf(
  snapshot: WorkflowSnapshot,
  actor: Actor,
  options: Partial<Pick<MachineContext, 'now' | 'facts'>> & { holidays?: string[] } = {},
): MachineContext {
  return {
    snapshot,
    now: options.now ?? MONDAY,
    calendar: { holidays: new Set(options.holidays ?? []) },
    actor,
    facts: options.facts ?? FACTS,
    assignees: { DSS: OWNER, MBD, OPS: SITE_HEAD } satisfies Record<StageTeam, number | null>,
  };
}

function ok(result: MachineResult) {
  if (!result.ok) throw new Error(`Expected success, got ${result.kind}: ${result.message}`);
  return result;
}

/** Runs actions one after another, each by the given person. */
function run(
  snapshot: WorkflowSnapshot,
  steps: [keyof typeof people, WorkflowAction][],
  start?: WorkflowState,
  now = MONDAY,
) {
  let state = start ?? startWorkflow(1, contextOf(snapshot, people.owner, { now })).state;
  const effects: string[] = [];
  for (const [who, action] of steps) {
    const result = ok(applyAction(state, action, contextOf(snapshot, people[who], { now })));
    state = result.state;
    effects.push(...result.effects.map((e) => e.type));
  }
  return { state, effects };
}

const complete = (
  outcome: string,
  comment?: string,
  details: StageDetails | undefined = DETAILS[outcome],
): WorkflowAction => ({
  type: 'COMPLETE',
  outcome,
  comment,
  details,
});

const CLIENT_PATH: [keyof typeof people, WorkflowAction][] = [
  ['owner', complete('DRAFT_READY')],
  ['dss', complete('ALIGNED')],
  ['owner', complete('APPROVED')],
  ['mbd', complete('CONFIRMED')],
  ['siteHead', complete('ACKNOWLEDGED', 'Read with the shift leads')],
];

describe('workflow start', () => {
  it('starts stage 1 for the SOP owner, due 7 SLA days later', () => {
    const started = startWorkflow(1, contextOf(snapshotFor('SOP_CLIENT'), people.owner));
    expect(started.state.currentStageNo).toBe(1);
    expect(started.state.tasks[0]).toMatchObject({
      status: 'IN_PROGRESS',
      assigneeUserId: OWNER,
      // Monday 10:00 plus 7 SLA days skips the weekend: Wednesday 10 March, 10:00.
      dueAt: '2027-03-10T04:30:00.000Z',
    });
    expect(started.effects).toEqual([{ type: 'DOCUMENT_STATUS', status: 'DRAFT' }]);
  });
});

describe('client SOP: stages 1 to 7', () => {
  it('runs every stage in order, publishes at stage 6 and completes at stage 7', () => {
    const snapshot = snapshotFor('SOP_CLIENT');
    const { state, effects } = run(snapshot, CLIENT_PATH);
    expect(state.currentStageNo).toBe(6);
    expect(state.tasks.map((t) => [t.stageNo, t.status])).toEqual([
      [1, 'COMPLETED'],
      [2, 'COMPLETED'],
      [3, 'COMPLETED'],
      [4, 'COMPLETED'],
      [5, 'COMPLETED'],
      [6, 'IN_PROGRESS'],
    ]);
    expect(effects).toEqual(['DOCUMENT_STATUS']);
    expect(state.tasks[3].assigneeUserId).toBe(MBD);
    expect(state.tasks[4].assigneeUserId).toBe(SITE_HEAD);

    const published = ok(
      applyAction(state, complete('PUBLISHED'), contextOf(snapshot, people.owner)),
    );
    expect(published.effects.map((e) => e.type)).toEqual(['PUBLISH']);
    expect(published.state).toMatchObject({ published: true, currentStageNo: 7 });

    const done = ok(
      applyAction(
        published.state,
        complete('ADDENDUM_UPDATED', 'Addendum A-12'),
        contextOf(snapshot, people.mbd),
      ),
    );
    expect(done.effects.map((e) => e.type)).toEqual(['COMPLETED']);
    expect(done.state).toMatchObject({ status: 'COMPLETED', currentStageNo: null });
  });

  it('refuses stage 1 without the draft document and stage 4 without the client confirmation', () => {
    const snapshot = snapshotFor('SOP_CLIENT');
    const start = startWorkflow(1, contextOf(snapshot, people.owner)).state;
    const noDocument = applyAction(
      start,
      complete('DRAFT_READY'),
      contextOf(snapshot, people.owner, { facts: { ...FACTS, draftHasDocument: false } }),
    );
    expect(noDocument).toMatchObject({ ok: false, kind: 'INVALID' });

    const atStage4 = run(snapshot, CLIENT_PATH.slice(0, 3)).state;
    const noEvidence = applyAction(
      atStage4,
      complete('CONFIRMED'),
      contextOf(snapshot, people.mbd, { facts: { ...FACTS, evidenceStages: [] } }),
    );
    expect(noEvidence).toMatchObject({
      ok: false,
      kind: 'INVALID',
      message: expect.stringMatching(/client confirmation/),
    });
  });

  it('lets only the owning team act on a stage (BR-15, C-03)', () => {
    const snapshot = snapshotFor('SOP_CLIENT');
    const atStage4 = run(snapshot, CLIENT_PATH.slice(0, 3)).state;
    expect(
      applyAction(atStage4, complete('CONFIRMED'), contextOf(snapshot, people.owner)),
    ).toMatchObject({
      ok: false,
      kind: 'FORBIDDEN',
    });
    const atStage5 = run(snapshot, CLIENT_PATH.slice(0, 4)).state;
    expect(
      applyAction(atStage5, complete('ACKNOWLEDGED', 'ok'), contextOf(snapshot, people.manager)),
    ).toMatchObject({ ok: false, kind: 'FORBIDDEN', message: expect.stringMatching(/Site Head/) });
  });

  it('needs a comment for the acknowledgement and a known result', () => {
    const snapshot = snapshotFor('SOP_CLIENT');
    const atStage5 = run(snapshot, CLIENT_PATH.slice(0, 4)).state;
    expect(
      applyAction(atStage5, complete('ACKNOWLEDGED'), contextOf(snapshot, people.siteHead)),
    ).toMatchObject({
      ok: false,
      kind: 'INVALID',
    });
    expect(
      applyAction(atStage5, complete('NOT_A_RESULT'), contextOf(snapshot, people.siteHead)),
    ).toMatchObject({
      ok: false,
      kind: 'INVALID',
    });
  });

  it('checks stages 4 and 5 before publishing (BR-09)', () => {
    const snapshot = snapshotFor('SOP_CLIENT');
    const atStage6 = run(snapshot, CLIENT_PATH).state;
    const broken: WorkflowState = {
      ...atStage6,
      tasks: atStage6.tasks.filter((t) => t.stageNo !== 5),
    };
    expect(
      applyAction(broken, complete('PUBLISHED'), contextOf(snapshot, people.owner)),
    ).toMatchObject({
      ok: false,
      kind: 'CONFLICT',
      message: 'Stage 5 must be completed before publishing',
    });
  });
});

describe('General SOP: stages 1, 2, 3, 5 and 6', () => {
  it('moves from stage 3 to stage 5 and ends with the publish (C-08, C-13)', () => {
    const snapshot = snapshotFor('SOP_GENERAL');
    expect(snapshot.stages.map((s) => s.stageNo)).toEqual([1, 2, 3, 5, 6]);
    const atStage5 = run(snapshot, CLIENT_PATH.slice(0, 3)).state;
    expect(atStage5.currentStageNo).toBe(5);

    const { state, effects } = run(
      snapshot,
      [
        ['siteHead', complete('ACKNOWLEDGED', 'Briefed')],
        ['owner', complete('PUBLISHED')],
      ],
      atStage5,
    );
    expect(effects).toEqual(['PUBLISH', 'COMPLETED']);
    expect(state).toMatchObject({ status: 'COMPLETED', published: true, currentStageNo: null });
  });

  it('can skip stage 5 but never stage 1 or stage 6', () => {
    const snapshot = snapshotFor('SOP_GENERAL');
    const start = startWorkflow(1, contextOf(snapshot, people.owner)).state;
    const skip: WorkflowAction = { type: 'SKIP', reason: 'Site Head on leave' };
    expect(applyAction(start, skip, contextOf(snapshot, people.manager))).toMatchObject({
      ok: false,
      kind: 'CONFLICT',
    });

    const atStage5 = run(snapshot, CLIENT_PATH.slice(0, 3)).state;
    const skipped = ok(applyAction(atStage5, skip, contextOf(snapshot, people.manager)));
    expect(skipped.state.currentStageNo).toBe(6);
    expect(skipped.touched[0]).toMatchObject({
      stageNo: 5,
      status: 'SKIPPED',
      comment: 'Site Head on leave',
    });
    expect(applyAction(skipped.state, skip, contextOf(snapshot, people.manager))).toMatchObject({
      ok: false,
      message: 'Stage 6 can never be skipped',
    });
    // A skipped stage 5 passes the publish gate: the skip is the logged override.
    expect(
      ok(applyAction(skipped.state, complete('PUBLISHED'), contextOf(snapshot, people.owner))).state
        .status,
    ).toBe('COMPLETED');
  });
});

describe('rework (BR-07, C-06, A-26)', () => {
  const snapshot = snapshotFor('SOP_CLIENT');

  it.each([
    ['a deviation at stage 2', 2, 'dss', 'DEVIATION'],
    ['changes asked at stage 3', 3, 'owner', 'APPROVED_WITH_CHANGES'],
    ['a rejection at stage 3', 3, 'owner', 'REJECTED'],
    ['client changes at stage 4', 4, 'mbd', 'CHANGES_REQUESTED'],
  ] as const)('%s returns to stage 1 as the next draft', (_name, stageNo, who, outcome) => {
    const at = run(snapshot, CLIENT_PATH.slice(0, stageNo - 1)).state;
    const result = ok(
      applyAction(at, complete(outcome, 'Clause 4.2 differs'), contextOf(snapshot, people[who])),
    );
    expect(result.state).toMatchObject({ draftNo: 2, currentStageNo: 1 });
    expect(result.state.tasks).toHaveLength(1);
    expect(result.touched[0]).toMatchObject({
      stageNo,
      draftNo: 1,
      status: 'REWORK_REQUIRED',
      outcome,
    });
    expect(result.effects).toEqual([
      { type: 'NEW_DRAFT', draftNo: 2 },
      { type: 'DOCUMENT_STATUS', status: 'DRAFT' },
    ]);
    expect(applyAction(at, complete(outcome), contextOf(snapshot, people[who]))).toMatchObject({
      ok: false,
      kind: 'INVALID',
    });
  });

  it('sends back from stage 5 with a reason, and never from stages 1, 6 or 7', () => {
    const atStage5 = run(snapshot, CLIENT_PATH.slice(0, 4)).state;
    const back: WorkflowAction = { type: 'RETURN', reason: 'Dock layout changed' };
    expect(
      ok(applyAction(atStage5, back, contextOf(snapshot, people.siteHead))).state.draftNo,
    ).toBe(2);
    expect(
      applyAction(atStage5, { type: 'RETURN' }, contextOf(snapshot, people.siteHead)),
    ).toMatchObject({
      ok: false,
      kind: 'INVALID',
    });

    const start = startWorkflow(1, contextOf(snapshot, people.owner)).state;
    expect(applyAction(start, back, contextOf(snapshot, people.owner))).toMatchObject({
      ok: false,
    });
    const atStage6 = run(snapshot, CLIENT_PATH).state;
    expect(applyAction(atStage6, back, contextOf(snapshot, people.owner))).toMatchObject({
      ok: false,
    });
  });

  it('follows the configuration: a stage without returns cannot send back', () => {
    const noReturns: WorkflowSnapshot = {
      ...snapshot,
      stages: snapshot.stages.map((s) => ({ ...s, allowReturn: false })),
    };
    const atStage2 = run(noReturns, CLIENT_PATH.slice(0, 1)).state;
    expect(
      applyAction(atStage2, { type: 'RETURN', reason: 'x' }, contextOf(noReturns, people.dss)),
    ).toMatchObject({ ok: false, kind: 'CONFLICT' });
  });
});

describe('hold, awaiting input and the SLA clock (BR-14, A-27)', () => {
  const snapshot = snapshotFor('SOP_CLIENT');
  const start = startWorkflow(1, contextOf(snapshot, people.owner)).state;
  const friday = new Date('2027-03-05T04:30:00Z');
  const nextMonday = new Date('2027-03-08T04:30:00Z');

  it('stops the clock on hold: the due date moves by the working time held', () => {
    const held = ok(
      applyAction(
        start,
        { type: 'HOLD', reason: 'Waiting for the agreement' },
        contextOf(snapshot, people.owner, { now: MONDAY }),
      ),
    );
    expect(held.touched[0]).toMatchObject({
      status: 'ON_HOLD',
      pausedRemainingSeconds: 7 * 86_400,
    });
    expect(held.effects).toContainEqual(
      expect.objectContaining({ type: 'INTERVAL_OPEN', kind: 'HOLD' }),
    );

    // Held Monday to the next Monday: 5 working days, so due 5 working days later.
    const resumed = ok(
      applyAction(
        held.state,
        { type: 'RESUME' },
        contextOf(snapshot, people.manager, { now: nextMonday }),
      ),
    );
    expect(resumed.touched[0]).toMatchObject({
      status: 'IN_PROGRESS',
      dueAt: '2027-03-17T04:30:00.000Z',
      holdSeconds: 7 * 86_400,
      pausedRemainingSeconds: null,
    });
  });

  it('lets only the SOP owner or the DSS Manager hold, and blocks work while held', () => {
    const hold: WorkflowAction = { type: 'HOLD', reason: 'x' };
    expect(applyAction(start, hold, contextOf(snapshot, people.dss))).toMatchObject({
      kind: 'FORBIDDEN',
    });
    const held = ok(applyAction(start, hold, contextOf(snapshot, people.owner))).state;
    expect(
      applyAction(held, complete('DRAFT_READY'), contextOf(snapshot, people.owner)),
    ).toMatchObject({
      kind: 'CONFLICT',
    });
    expect(applyAction(held, hold, contextOf(snapshot, people.owner))).toMatchObject({
      kind: 'CONFLICT',
    });
    expect(applyAction(start, { type: 'HOLD' }, contextOf(snapshot, people.owner))).toMatchObject({
      kind: 'INVALID',
    });
  });

  it('does not count awaiting-input time when the setting says so (B-05)', () => {
    const waiting = ok(
      applyAction(
        start,
        { type: 'AWAIT_INPUT', reason: 'Asked the client' },
        contextOf(snapshot, people.owner, { now: MONDAY }),
      ),
    ).state;
    const back = ok(
      applyAction(
        waiting,
        { type: 'INPUT_RECEIVED' },
        contextOf(snapshot, people.owner, { now: friday }),
      ),
    );
    expect(back.touched[0]).toMatchObject({
      status: 'IN_PROGRESS',
      awaitingSeconds: 4 * 86_400,
      dueAt: '2027-03-16T04:30:00.000Z',
    });
  });

  it('counts awaiting-input time when the setting says so', () => {
    const counting = snapshotFor('SOP_CLIENT', true);
    const begun = startWorkflow(1, contextOf(counting, people.owner)).state;
    const waiting = ok(
      applyAction(begun, { type: 'AWAIT_INPUT', reason: 'x' }, contextOf(counting, people.owner)),
    ).state;
    const back = ok(
      applyAction(
        waiting,
        { type: 'INPUT_RECEIVED' },
        contextOf(counting, people.owner, { now: friday }),
      ),
    );
    expect(back.touched[0].dueAt).toBe(begun.tasks[0].dueAt);
  });

  it('returns to awaiting input after a hold that started while waiting', () => {
    const waiting = ok(
      applyAction(start, { type: 'AWAIT_INPUT', reason: 'x' }, contextOf(snapshot, people.owner)),
    ).state;
    const held = ok(
      applyAction(waiting, { type: 'HOLD', reason: 'y' }, contextOf(snapshot, people.owner)),
    );
    expect(held.effects.map((e) => e.type)).toEqual(['INTERVAL_CLOSE', 'INTERVAL_OPEN']);
    const resumed = ok(
      applyAction(held.state, { type: 'RESUME' }, contextOf(snapshot, people.owner)),
    );
    expect(resumed.touched[0].status).toBe('AWAITING_INPUT');
    expect(resumed.effects.map((e) => e.type)).toEqual(['INTERVAL_CLOSE', 'INTERVAL_OPEN']);
  });

  it('keeps an overdue stage overdue after a hold', () => {
    const late = new Date('2027-03-15T04:30:00Z');
    const held = ok(
      applyAction(
        start,
        { type: 'HOLD', reason: 'x' },
        contextOf(snapshot, people.owner, { now: late }),
      ),
    );
    expect(held.touched[0].pausedRemainingSeconds).toBe(0);
    const resumed = ok(
      applyAction(
        held.state,
        { type: 'RESUME' },
        contextOf(snapshot, people.owner, { now: new Date('2027-03-20T04:30:00Z') }),
      ),
    );
    expect(resumed.touched[0].dueAt).toBe(start.tasks[0].dueAt);
  });
});

describe('cancellation in two steps (A-05)', () => {
  const snapshot = snapshotFor('SOP_CLIENT');
  const start = startWorkflow(1, contextOf(snapshot, people.owner)).state;
  const request: WorkflowAction = { type: 'REQUEST_CANCEL', reason: 'Client left' };

  it('the owner asks, work stops, and the DSS Manager approves or refuses', () => {
    expect(applyAction(start, request, contextOf(snapshot, people.dss))).toMatchObject({
      kind: 'FORBIDDEN',
    });
    const asked = ok(applyAction(start, request, contextOf(snapshot, people.owner))).state;
    expect(asked.cancelRequest).toMatchObject({ reason: 'Client left', byUserId: OWNER });
    expect(
      applyAction(asked, complete('DRAFT_READY'), contextOf(snapshot, people.owner)),
    ).toMatchObject({
      kind: 'CONFLICT',
    });
    expect(
      applyAction(asked, { type: 'APPROVE_CANCEL' }, contextOf(snapshot, people.owner)),
    ).toMatchObject({
      kind: 'FORBIDDEN',
    });

    const refused = ok(
      applyAction(
        asked,
        { type: 'REJECT_CANCEL', reason: 'Still needed' },
        contextOf(snapshot, people.manager),
      ),
    );
    expect(refused.state.cancelRequest).toBeNull();

    const again = ok(applyAction(refused.state, request, contextOf(snapshot, people.owner))).state;
    const cancelled = ok(
      applyAction(again, { type: 'APPROVE_CANCEL' }, contextOf(snapshot, people.manager)),
    );
    expect(cancelled.effects.map((e) => e.type)).toEqual(['CANCELLED']);
    expect(cancelled.state).toMatchObject({ status: 'CANCELLED', currentStageNo: null });
    expect(cancelled.touched[0].status).toBe('CANCELLED');
    expect(
      applyAction(cancelled.state, complete('DRAFT_READY'), contextOf(snapshot, people.owner)),
    ).toMatchObject({
      kind: 'CONFLICT',
      message: 'This workflow has ended',
    });
  });

  it('cannot cancel once the new version is Active', () => {
    const atStage6 = run(snapshot, CLIENT_PATH).state;
    const published = ok(
      applyAction(atStage6, complete('PUBLISHED'), contextOf(snapshot, people.owner)),
    ).state;
    expect(applyAction(published, request, contextOf(snapshot, people.owner))).toMatchObject({
      kind: 'CONFLICT',
    });
  });
});

describe('available actions', () => {
  const snapshot = snapshotFor('SOP_CLIENT');
  const start = startWorkflow(1, contextOf(snapshot, people.owner)).state;
  const types = (actor: Actor) =>
    availableActions(start, contextOf(snapshot, actor)).map((a) => a.type);

  it('shows each person only what they may do', () => {
    expect(types(people.owner)).toEqual(['COMPLETE', 'AWAIT_INPUT', 'HOLD', 'REQUEST_CANCEL']);
    expect(types(people.dss)).toEqual(['COMPLETE', 'AWAIT_INPUT']);
    expect(types(people.manager)).toEqual(['COMPLETE', 'AWAIT_INPUT', 'HOLD', 'REQUEST_CANCEL']);
    expect(types(people.viewer)).toEqual([]);
    expect(
      availableActions(start, contextOf(snapshot, people.owner))[0].outcomes.map((o) => o.key),
    ).toEqual(['DRAFT_READY']);
  });
});

describe('SLA indicator and stage teams', () => {
  const calendar = { holidays: new Set<string>() };
  const task = {
    status: 'IN_PROGRESS' as const,
    dueAt: '2027-03-10T04:30:00.000Z',
    pausedRemainingSeconds: null,
  };

  it('is on track, due soon within 2 SLA days, then over SLA', () => {
    expect(slaIndicator(task, MONDAY, 2, calendar)).toBe('ON_TRACK');
    expect(slaIndicator(task, new Date('2027-03-08T04:30:00Z'), 2, calendar)).toBe('DUE_SOON');
    expect(slaIndicator(task, new Date('2027-03-10T05:00:00Z'), 2, calendar)).toBe('OVER_SLA');
    expect(slaIndicator({ ...task, status: 'COMPLETED' }, MONDAY, 2, calendar)).toBeNull();
    expect(
      slaIndicator(
        { ...task, status: 'ON_HOLD', pausedRemainingSeconds: 86_400 },
        MONDAY,
        2,
        calendar,
      ),
    ).toBe('DUE_SOON');
  });

  it('gives DSS to DSS staff, MBD to the client owner and OPS to the Site Head only', () => {
    const base = { isClientMbdOwner: false, isWarehouseSiteHead: false };
    expect(stageTeamsFor({ ...base, roles: ['DSS_MEMBER'], teamKey: 'DSS' })).toEqual(['DSS']);
    expect(stageTeamsFor({ ...base, roles: ['MBD_MEMBER'], teamKey: 'MBD' })).toEqual([]);
    expect(
      stageTeamsFor({ ...base, roles: ['MBD_MEMBER'], teamKey: 'MBD', isClientMbdOwner: true }),
    ).toEqual(['MBD']);
    expect(stageTeamsFor({ ...base, roles: ['OPS_MEMBER'], teamKey: 'OPS' })).toEqual([]);
    expect(
      stageTeamsFor({ ...base, roles: ['OPS_MEMBER'], teamKey: 'OPS', isWarehouseSiteHead: true }),
    ).toEqual(['OPS']);
    expect(stageTeamsFor({ ...base, roles: ['TEAM_MANAGER'], teamKey: 'DSS' })).toEqual([]);
  });
});

describe('definition rules', () => {
  const client = DEFAULT_WORKFLOW_DEFINITIONS[0].stages;
  const general = DEFAULT_WORKFLOW_DEFINITIONS[1].stages;

  it('accepts the defaults', () => {
    expect(definitionProblems(WORKFLOW_KEYS.SOP_CLIENT, client)).toEqual([]);
    expect(definitionProblems(WORKFLOW_KEYS.SOP_GENERAL, general)).toEqual([]);
  });

  it('keeps stages 1 and 6, client stages off General SOPs, and no returns after publishing', () => {
    const changed = client.map((s) =>
      s.stageNo === 1
        ? { ...s, applies: false }
        : s.stageNo === 7
          ? { ...s, allowReturn: true }
          : s,
    );
    expect(definitionProblems(WORKFLOW_KEYS.SOP_CLIENT, changed).map((p) => p.field)).toEqual([
      'stages.0.applies',
      'stages.6.allowReturn',
    ]);
    const withClientStage = general.map((s) => (s.stageNo === 4 ? { ...s, applies: true } : s));
    expect(definitionProblems(WORKFLOW_KEYS.SOP_GENERAL, withClientStage)).toHaveLength(1);
    expect(definitionProblems(WORKFLOW_KEYS.SOP_CLIENT, client.slice(1))).toHaveLength(1);
  });
});

describe('stage fields and reviewers (Step 7)', () => {
  const client = snapshotFor('SOP_CLIENT');
  const general = snapshotFor('SOP_GENERAL');
  const atStage = (snapshot: WorkflowSnapshot, stageNo: number) =>
    run(snapshot, CLIENT_PATH.slice(0, stageNo - 1)).state;

  it('stage 2 records the agreement reference; a General SOP attaches a reference file (A-09)', () => {
    const noReference = applyAction(
      atStage(client, 2),
      complete('ALIGNED', undefined, {}),
      contextOf(client, people.dss),
    );
    expect(noReference).toMatchObject({ ok: false, message: expect.stringMatching(/Agreement/) });
    const deviation = ok(
      applyAction(
        atStage(client, 2),
        complete('DEVIATION', 'Clause 4.2 says 48 hours'),
        contextOf(client, people.dss),
      ),
    );
    expect(deviation.touched[0]).toMatchObject({
      status: 'REWORK_REQUIRED',
      details: { agreementReference: 'Clause 4.2' },
    });

    const generalAt2 = run(general, CLIENT_PATH.slice(0, 1)).state;
    const noFile = applyAction(
      generalAt2,
      complete('ALIGNED'),
      contextOf(general, people.dss, { facts: { ...FACTS, evidenceStages: [] } }),
    );
    expect(noFile).toMatchObject({ ok: false, message: expect.stringMatching(/reference file/) });
    const aligned = ok(
      applyAction(generalAt2, complete('ALIGNED', undefined, {}), contextOf(general, people.dss)),
    );
    expect(aligned.touched[0].details).toBeNull();
  });

  it('stage 3 needs every nominated reviewer to respond, and the owner concludes', () => {
    const at3 = atStage(client, 3);
    const facts = (nominated: number, responded: number) => ({
      facts: { ...FACTS, reviews: { nominated, responded, actorIsReviewer: false } },
    });
    expect(
      applyAction(at3, complete('APPROVED'), contextOf(client, people.owner, facts(0, 0))),
    ).toMatchObject({ ok: false, kind: 'INVALID', message: expect.stringMatching(/Nominate/) });
    expect(
      applyAction(at3, complete('APPROVED'), contextOf(client, people.owner, facts(2, 1))),
    ).toMatchObject({ ok: false, kind: 'CONFLICT' });
    expect(
      applyAction(at3, complete('APPROVED'), contextOf(client, people.dss, facts(1, 1))),
    ).toMatchObject({
      ok: false,
      kind: 'FORBIDDEN',
    });
    expect(availableActions(at3, contextOf(client, people.dss)).map((a) => a.type)).not.toContain(
      'COMPLETE',
    );
    const rejected = ok(
      applyAction(
        at3,
        complete('REJECTED', 'Wrong cut-off times'),
        contextOf(client, people.manager, facts(2, 2)),
      ),
    );
    expect(rejected.state).toMatchObject({ draftNo: 2, currentStageNo: 1 });
  });

  it('only the owner or the DSS Manager nominates, only a reviewer responds, only at stage 3', () => {
    const at3 = atStage(client, 3);
    const reviewer = { ...FACTS, reviews: { nominated: 1, responded: 0, actorIsReviewer: true } };
    expect(reviewGuard(at3, 'NOMINATE', contextOf(client, people.owner))).toBeNull();
    expect(reviewGuard(at3, 'NOMINATE', contextOf(client, people.manager))).toBeNull();
    expect(reviewGuard(at3, 'NOMINATE', contextOf(client, people.dss))).toMatchObject({
      kind: 'FORBIDDEN',
    });
    expect(
      reviewGuard(at3, 'RESPOND', contextOf(client, people.viewer, { facts: reviewer })),
    ).toBeNull();
    expect(reviewGuard(at3, 'RESPOND', contextOf(client, people.viewer))).toMatchObject({
      kind: 'FORBIDDEN',
    });
    expect(
      reviewGuard(atStage(client, 2), 'NOMINATE', contextOf(client, people.owner)),
    ).toMatchObject({
      kind: 'CONFLICT',
    });
    const held = run(
      client,
      [['owner', { type: 'HOLD', reason: 'Waiting for the client' }]],
      at3,
    ).state;
    expect(
      reviewGuard(held, 'RESPOND', contextOf(client, people.viewer, { facts: reviewer })),
    ).toMatchObject({
      kind: 'CONFLICT',
    });
  });

  it('stage 4 records when the SOP was sent and answered; a change request returns to stage 1', () => {
    const at4 = atStage(client, 4);
    const tooEarly = complete('CONFIRMED', undefined, {
      sentOn: '2027-02-26',
      respondedOn: '2027-02-22',
    });
    expect(applyAction(at4, tooEarly, contextOf(client, people.mbd))).toMatchObject({
      ok: false,
      message: expect.stringMatching(/before/),
    });
    const future = complete('CONFIRMED', undefined, {
      sentOn: '2027-02-22',
      respondedOn: '2027-03-02',
    });
    expect(applyAction(at4, future, contextOf(client, people.mbd))).toMatchObject({
      ok: false,
      message: expect.stringMatching(/future/),
    });
    const changes = ok(
      applyAction(
        at4,
        complete('CHANGES_REQUESTED', 'Add the returns process'),
        contextOf(client, people.mbd),
      ),
    );
    expect(changes.state).toMatchObject({ draftNo: 2, currentStageNo: 1 });
    expect(changes.touched[0].details).toEqual(DETAILS.CHANGES_REQUESTED);
  });

  it('stage 5 records the name and date (C-04); stage 7 the addendum reference, date and file', () => {
    const at5 = atStage(client, 5);
    expect(
      applyAction(
        at5,
        complete('ACKNOWLEDGED', 'Read with the team', { acknowledgedOn: '2027-03-01' }),
        contextOf(client, people.siteHead),
      ),
    ).toMatchObject({ ok: false, message: expect.stringMatching(/name/) });

    const at6 = run(client, CLIENT_PATH).state;
    const at7 = ok(applyAction(at6, complete('PUBLISHED'), contextOf(client, people.owner))).state;
    expect(
      applyAction(
        at7,
        complete('ADDENDUM_UPDATED'),
        contextOf(client, people.mbd, { facts: { ...FACTS, evidenceStages: [] } }),
      ),
    ).toMatchObject({ ok: false, message: expect.stringMatching(/addendum file/) });
    const done = ok(applyAction(at7, complete('ADDENDUM_UPDATED'), contextOf(client, people.mbd)));
    expect(done.touched[0].details).toEqual(DETAILS.ADDENDUM_UPDATED);
  });

  it('keeps only the fields of the stage and refuses dates that do not exist', () => {
    expect(
      checkStageDetails(
        'SITE_ACKNOWLEDGEMENT',
        false,
        { ...DETAILS.ACKNOWLEDGED, sentOn: '2027-01-01' },
        MONDAY,
      ),
    ).toEqual({ ok: true, details: DETAILS.ACKNOWLEDGED });
    expect(
      checkStageDetails(
        'ADDENDUM',
        false,
        { addendumReference: 'A', addendumDate: '2027-02-30' },
        MONDAY,
      ),
    ).toMatchObject({ ok: false, message: expect.stringMatching(/not a real date/) });
    expect(checkStageDetails('REVIEW', false, undefined, MONDAY)).toEqual({
      ok: true,
      details: null,
    });
  });
});
