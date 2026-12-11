import { z } from 'zod';
import { addSlaDays, type CalendarOptions, workingMsBetween } from '../sla-calendar.js';
import {
  type StageKey,
  type StageTeam,
  WORKFLOW_KEYS,
  type WorkflowSnapshot,
} from './definitions.js';
import { checkStageDetails, type StageDetails, stageDetailsSchema } from './stage-details.js';

/**
 * The SOP workflow as a pure state machine (PLT-03). It gets the current state, one
 * action and the facts it needs, and answers the new state plus what the API must do
 * (effects). No database, no clock of its own: the API passes "now" and the calendar,
 * so every rule here is tested without MySQL.
 *
 * Rules: BR-04 to BR-10, BR-14, BR-15, A-05, A-07, A-25 to A-27, C-03, C-05 to C-08.
 */

/** BRS 5.3 workflow status per stage, plus SKIPPED for C-05. */
export const STAGE_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'AWAITING_INPUT',
  'REWORK_REQUIRED',
  'ON_HOLD',
  'COMPLETED',
  'CANCELLED',
  'SKIPPED',
] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  AWAITING_INPUT: 'Awaiting input',
  REWORK_REQUIRED: 'Rework required',
  ON_HOLD: 'On hold',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  SKIPPED: 'Skipped',
};

export const WORKFLOW_STATUSES = ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const WORKFLOW_STATUS_LABELS: Record<WorkflowStatus, string> = {
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

/** A stage task that is open: someone still has work to do on it. */
export function isOpenStageStatus(status: StageStatus): boolean {
  return status === 'IN_PROGRESS' || status === 'AWAITING_INPUT' || status === 'ON_HOLD';
}

export interface StageOutcome {
  key: string;
  label: string;
  /** Sends the SOP back to stage 1 as a new draft (BR-07, C-06). */
  returns: boolean;
  needsComment: boolean;
  /** Stage 1: the draft document must be uploaded. */
  needsDocument?: boolean;
  /** A file must be uploaded on the stage first, such as the client confirmation (BR-08). */
  needsEvidence?: string;
}

export const STAGE_OUTCOMES: Record<StageKey, readonly StageOutcome[]> = {
  DEVELOPMENT: [
    {
      key: 'DRAFT_READY',
      label: 'Draft ready',
      returns: false,
      needsComment: false,
      needsDocument: true,
    },
  ],
  VALIDATION: [
    { key: 'ALIGNED', label: 'Aligned', returns: false, needsComment: false },
    { key: 'DEVIATION', label: 'Deviation', returns: true, needsComment: true },
  ],
  REVIEW: [
    { key: 'APPROVED', label: 'Approved', returns: false, needsComment: false },
    {
      key: 'APPROVED_WITH_CHANGES',
      label: 'Approved with changes',
      returns: true,
      needsComment: true,
    },
    { key: 'REJECTED', label: 'Rejected', returns: true, needsComment: true },
  ],
  CLIENT_CONFIRMATION: [
    {
      key: 'CONFIRMED',
      label: 'Client confirmed',
      returns: false,
      needsComment: false,
      needsEvidence: 'Upload the client confirmation first',
    },
    {
      key: 'CHANGES_REQUESTED',
      label: 'Client asked for changes',
      returns: true,
      needsComment: true,
    },
  ],
  SITE_ACKNOWLEDGEMENT: [
    { key: 'ACKNOWLEDGED', label: 'Acknowledged', returns: false, needsComment: true },
  ],
  PUBLISH: [
    {
      key: 'PUBLISHED',
      label: 'Publish as the Active version',
      returns: false,
      needsComment: false,
    },
  ],
  ADDENDUM: [
    {
      key: 'ADDENDUM_UPDATED',
      label: 'Addendum updated',
      returns: false,
      needsComment: false,
      needsEvidence: 'Upload the addendum file first',
    },
  ],
};

/** A General SOP has no agreement: stage 2 attaches a reference file instead (A-09). */
const GENERAL_REFERENCE_FILE = 'Attach the reference file first';

/** What must be uploaded on the stage before this result can be recorded, or null. */
export function evidenceNeeded(
  stageKey: StageKey,
  outcomeKey: string,
  general: boolean,
): string | null {
  if (stageKey === 'VALIDATION' && general) return GENERAL_REFERENCE_FILE;
  return STAGE_OUTCOMES[stageKey].find((o) => o.key === outcomeKey)?.needsEvidence ?? null;
}

export function outcomeLabel(stageKey: StageKey, outcome: string | null): string | null {
  if (!outcome) return null;
  return STAGE_OUTCOMES[stageKey].find((o) => o.key === outcome)?.label ?? outcome;
}

export const WORKFLOW_ACTION_TYPES = [
  'COMPLETE',
  'RETURN',
  'AWAIT_INPUT',
  'INPUT_RECEIVED',
  'HOLD',
  'RESUME',
  'SKIP',
  'REQUEST_CANCEL',
  'APPROVE_CANCEL',
  'REJECT_CANCEL',
] as const;
export type WorkflowActionType = (typeof WORKFLOW_ACTION_TYPES)[number];

export const WORKFLOW_ACTION_LABELS: Record<WorkflowActionType, string> = {
  COMPLETE: 'Complete the stage',
  RETURN: 'Send back to stage 1',
  AWAIT_INPUT: 'Mark as awaiting input',
  INPUT_RECEIVED: 'Input received',
  HOLD: 'Put on hold',
  RESUME: 'Resume',
  SKIP: 'Skip this stage',
  REQUEST_CANCEL: 'Ask to cancel the workflow',
  APPROVE_CANCEL: 'Approve the cancellation',
  REJECT_CANCEL: 'Refuse the cancellation',
};

/** Actions whose reason is required and written to the history (FR-SOP-14, FR-SOP-15, C-05). */
const REASON_REQUIRED: readonly WorkflowActionType[] = [
  'RETURN',
  'AWAIT_INPUT',
  'HOLD',
  'SKIP',
  'REQUEST_CANCEL',
  'REJECT_CANCEL',
];

export function actionNeedsReason(type: WorkflowActionType): boolean {
  return REASON_REQUIRED.includes(type);
}

export const workflowActionRequestSchema = z.strictObject({
  /** The workflow version the person saw; another change in between answers 409. */
  rowVersion: z.number().int().min(0),
  type: z.enum(WORKFLOW_ACTION_TYPES),
  outcome: z.string().trim().max(40).optional(),
  reason: z.string().trim().max(1000).optional(),
  comment: z.string().trim().max(2000).optional(),
  /** The fields of the stage being completed (stage-details.ts). */
  details: stageDetailsSchema.optional(),
});
export type WorkflowActionRequest = z.infer<typeof workflowActionRequestSchema>;
export type WorkflowAction = Omit<WorkflowActionRequest, 'rowVersion'>;

export interface TaskState {
  stageNo: number;
  draftNo: number;
  status: StageStatus;
  assigneeUserId: number | null;
  startedAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  completedById: number | null;
  outcome: string | null;
  comment: string | null;
  details: StageDetails | null;
  /** When the status last changed: hold and awaiting time is counted from here. */
  statusChangedAt: string | null;
  holdSeconds: number;
  awaitingSeconds: number;
  /** Working time left until dueAt when the SLA clock stopped; null while it runs (BR-14). */
  pausedRemainingSeconds: number | null;
  statusBeforeHold: 'IN_PROGRESS' | 'AWAITING_INPUT' | null;
}

export interface WorkflowState {
  status: WorkflowStatus;
  draftNo: number;
  currentStageNo: number | null;
  /** Stage 6 is done: the version is Active and can no longer go back or be cancelled. */
  published: boolean;
  cancelRequest: { reason: string; byUserId: number; at: string } | null;
  /** Tasks of the current draft. */
  tasks: TaskState[];
}

export interface Actor {
  userId: number;
  /** The stage teams this person may act for on this SOP (see stageTeamsFor). */
  teams: readonly StageTeam[];
  /** DSS Manager or administrator: skip, approve cancellation, hold (C-05, A-05, A-27). */
  isManager: boolean;
  isSopOwner: boolean;
}

export interface MachineContext {
  snapshot: WorkflowSnapshot;
  now: Date;
  calendar: CalendarOptions;
  actor: Actor;
  facts: {
    /** An SOP document is uploaded on the current draft. */
    draftHasDocument: boolean;
    /** Stage numbers of the current draft with evidence uploaded. */
    evidenceStages: readonly number[];
    /** Reviewers of the current draft's stage 3, and whether the person acting is one. */
    reviews: { nominated: number; responded: number; actorIsReviewer: boolean };
  };
  /** Who gets a stage when it starts, per owning team. */
  assignees: Record<StageTeam, number | null>;
}

export type IntervalKind = 'HOLD' | 'AWAITING';

export type WorkflowEffect =
  | { type: 'NEW_DRAFT'; draftNo: number }
  | { type: 'DOCUMENT_STATUS'; status: 'DRAFT' | 'IN_APPROVAL' }
  | { type: 'PUBLISH' }
  | { type: 'COMPLETED' }
  | { type: 'CANCELLED' }
  | {
      type: 'INTERVAL_OPEN';
      kind: IntervalKind;
      stageNo: number;
      draftNo: number;
      reason: string | null;
    }
  | { type: 'INTERVAL_CLOSE'; kind: IntervalKind; stageNo: number; draftNo: number };

export interface WorkflowEvent {
  action: WorkflowActionType | 'STARTED';
  stageNo: number | null;
  draftNo: number;
  fromStatus: StageStatus | null;
  toStatus: StageStatus | null;
  outcome: string | null;
  reason: string | null;
}

export type MachineError = {
  ok: false;
  kind: 'FORBIDDEN' | 'CONFLICT' | 'INVALID';
  message: string;
};

export type MachineResult =
  | {
      ok: true;
      state: WorkflowState;
      /** Tasks created or changed, including the task a return closes on the old draft. */
      touched: TaskState[];
      effects: WorkflowEffect[];
      event: WorkflowEvent;
    }
  | MachineError;

const DAY_SECONDS = 86_400;

function fail(kind: MachineError['kind'], message: string): MachineError {
  return { ok: false, kind, message };
}

/** The SLA clock runs while In progress, and while Awaiting input when that counts (BR-14). */
function clockRuns(status: StageStatus, awaitingCounts: boolean): boolean {
  return status === 'IN_PROGRESS' || (status === 'AWAITING_INPUT' && awaitingCounts);
}

/**
 * Moves a task to a new status: adds the time spent in hold or awaiting, and stops or
 * restarts the SLA clock. When the clock restarts, the due date moves by the time stopped.
 */
function changeStatus(task: TaskState, to: StageStatus, ctx: MachineContext): TaskState {
  const now = ctx.now;
  const next: TaskState = { ...task, status: to, statusChangedAt: now.toISOString() };
  if (task.statusChangedAt) {
    const seconds = Math.max(
      0,
      Math.round((now.getTime() - new Date(task.statusChangedAt).getTime()) / 1000),
    );
    if (task.status === 'ON_HOLD') next.holdSeconds += seconds;
    if (task.status === 'AWAITING_INPUT') next.awaitingSeconds += seconds;
  }
  const awaitingCounts = ctx.snapshot.awaitingCounts;
  const ranBefore = clockRuns(task.status, awaitingCounts);
  const runsAfter = clockRuns(to, awaitingCounts);
  if (ranBefore && !runsAfter && task.dueAt && isOpenStageStatus(to)) {
    const due = new Date(task.dueAt);
    next.pausedRemainingSeconds =
      due > now ? Math.round(workingMsBetween(now, due, ctx.calendar) / 1000) : 0;
  }
  if (!ranBefore && runsAfter && task.pausedRemainingSeconds !== null) {
    // An overdue stage stays overdue: its due date does not move.
    if (task.pausedRemainingSeconds > 0) {
      next.dueAt = addSlaDays(
        now,
        task.pausedRemainingSeconds / DAY_SECONDS,
        ctx.calendar,
      ).toISOString();
    }
    next.pausedRemainingSeconds = null;
  }
  if (!isOpenStageStatus(to)) next.pausedRemainingSeconds = null;
  return next;
}

function startTask(
  stage: WorkflowSnapshot['stages'][number],
  draftNo: number,
  ctx: MachineContext,
): TaskState {
  const now = ctx.now.toISOString();
  return {
    stageNo: stage.stageNo,
    draftNo,
    status: 'IN_PROGRESS',
    assigneeUserId: ctx.assignees[stage.teamKey],
    startedAt: now,
    dueAt: addSlaDays(ctx.now, stage.slaDays, ctx.calendar).toISOString(),
    completedAt: null,
    completedById: null,
    outcome: null,
    comment: null,
    details: null,
    statusChangedAt: now,
    holdSeconds: 0,
    awaitingSeconds: 0,
    pausedRemainingSeconds: null,
    statusBeforeHold: null,
  };
}

/** The first state of a new workflow: stage 1 in progress on the given draft (FR-SOP-06). */
export function startWorkflow(
  draftNo: number,
  ctx: MachineContext,
): Extract<MachineResult, { ok: true }> {
  const first = ctx.snapshot.stages[0];
  const task = startTask(first, draftNo, ctx);
  return {
    ok: true,
    state: {
      status: 'IN_PROGRESS',
      draftNo,
      currentStageNo: first.stageNo,
      published: false,
      cancelRequest: null,
      tasks: [task],
    },
    touched: [task],
    effects: [{ type: 'DOCUMENT_STATUS', status: 'DRAFT' }],
    event: {
      action: 'STARTED',
      stageNo: first.stageNo,
      draftNo,
      fromStatus: null,
      toStatus: 'IN_PROGRESS',
      outcome: null,
      reason: null,
    },
  };
}

interface Current {
  stage: WorkflowSnapshot['stages'][number];
  task: TaskState;
  index: number;
}

function currentOf(state: WorkflowState, ctx: MachineContext): Current | null {
  if (state.currentStageNo === null) return null;
  const index = ctx.snapshot.stages.findIndex((s) => s.stageNo === state.currentStageNo);
  const task = state.tasks.find((t) => t.stageNo === state.currentStageNo);
  if (index < 0 || !task) return null;
  return { stage: ctx.snapshot.stages[index], task, index };
}

/**
 * Whether the action is allowed now for this person, ignoring the reason, outcome and
 * uploads it needs. availableActions uses this to show only the buttons that can work.
 */
function guard(
  state: WorkflowState,
  type: WorkflowActionType,
  ctx: MachineContext,
): MachineError | null {
  if (state.status !== 'IN_PROGRESS') return fail('CONFLICT', 'This workflow has ended');
  const current = currentOf(state, ctx);
  if (!current) return fail('CONFLICT', 'This workflow has no current stage');
  const { stage, task, index } = current;
  const { actor } = ctx;
  const onTeam = actor.teams.includes(stage.teamKey);
  const ownerOrManager = actor.isSopOwner || actor.isManager;
  const cancelPending = state.cancelRequest !== null;
  const working = task.status === 'IN_PROGRESS' || task.status === 'AWAITING_INPUT';

  switch (type) {
    case 'COMPLETE':
    case 'RETURN':
    case 'AWAIT_INPUT':
    case 'INPUT_RECEIVED': {
      if (!onTeam) {
        return fail(
          'FORBIDDEN',
          `Stage ${stage.stageNo} is done by ${stage.teamKey === 'OPS' ? 'the Site Head of the warehouse' : `the ${stage.teamKey} team`}`,
        );
      }
      if (type === 'COMPLETE' && stage.key === 'REVIEW' && !ownerOrManager) {
        return fail('FORBIDDEN', 'The SOP owner or the DSS Manager records the review conclusion');
      }
      if (type === 'AWAIT_INPUT' && task.status !== 'IN_PROGRESS') {
        return fail('CONFLICT', 'Only a stage in progress can wait for input');
      }
      if (type === 'INPUT_RECEIVED' && task.status !== 'AWAITING_INPUT') {
        return fail('CONFLICT', 'This stage is not waiting for input');
      }
      if ((type === 'COMPLETE' || type === 'RETURN') && !working) {
        return fail('CONFLICT', 'Resume the stage first');
      }
      if ((type === 'COMPLETE' || type === 'RETURN') && cancelPending) {
        return fail('CONFLICT', 'A cancellation is waiting for the DSS Manager');
      }
      if (type === 'RETURN' && (!stage.allowReturn || state.published)) {
        return fail('CONFLICT', `Stage ${stage.stageNo} cannot send the SOP back`);
      }
      return null;
    }
    case 'HOLD':
      if (!ownerOrManager)
        return fail('FORBIDDEN', 'Only the SOP owner or the DSS Manager can put a stage on hold');
      if (!working) return fail('CONFLICT', 'The stage is already on hold');
      return null;
    case 'RESUME':
      if (!ownerOrManager)
        return fail('FORBIDDEN', 'Only the SOP owner or the DSS Manager can resume');
      if (task.status !== 'ON_HOLD') return fail('CONFLICT', 'The stage is not on hold');
      return null;
    case 'SKIP': {
      if (!actor.isManager)
        return fail('FORBIDDEN', 'Only the DSS Manager or an administrator can skip a stage');
      if (cancelPending) return fail('CONFLICT', 'A cancellation is waiting for the DSS Manager');
      const last = index === ctx.snapshot.stages.length - 1;
      if (index === 0 || last || stage.key === 'PUBLISH') {
        return fail('CONFLICT', `Stage ${stage.stageNo} can never be skipped`);
      }
      return null;
    }
    case 'REQUEST_CANCEL':
      if (!ownerOrManager)
        return fail('FORBIDDEN', 'Only the SOP owner or the DSS Manager can ask to cancel');
      if (state.published)
        return fail('CONFLICT', 'The new version is already Active; it cannot be cancelled');
      if (cancelPending) return fail('CONFLICT', 'A cancellation is already waiting');
      return null;
    case 'APPROVE_CANCEL':
    case 'REJECT_CANCEL':
      if (!actor.isManager)
        return fail('FORBIDDEN', 'Only the DSS Manager decides on a cancellation');
      if (!cancelPending) return fail('CONFLICT', 'No cancellation is waiting');
      return null;
  }
}

/** Every action this person may take now, with the outcomes for "Complete". */
export function availableActions(
  state: WorkflowState,
  ctx: MachineContext,
): { type: WorkflowActionType; outcomes: readonly StageOutcome[] }[] {
  const current = currentOf(state, ctx);
  return WORKFLOW_ACTION_TYPES.filter((type) => guard(state, type, ctx) === null).map((type) => ({
    type,
    outcomes: type === 'COMPLETE' && current ? STAGE_OUTCOMES[current.stage.key] : [],
  }));
}

/**
 * Stage 3 reviewers (B-15): the SOP owner or the DSS Manager nominates and removes them;
 * each nominated reviewer responds. Both only while stage 3 is being worked on.
 */
export function reviewGuard(
  state: WorkflowState,
  operation: 'NOMINATE' | 'RESPOND',
  ctx: MachineContext,
): MachineError | null {
  if (state.status !== 'IN_PROGRESS') return fail('CONFLICT', 'This workflow has ended');
  const current = currentOf(state, ctx);
  if (current?.stage.key !== 'REVIEW') {
    return fail(
      'CONFLICT',
      'Reviewers take part only while the internal review is the current stage',
    );
  }
  if (state.cancelRequest) return fail('CONFLICT', 'A cancellation is waiting for the DSS Manager');
  if (current.task.status === 'ON_HOLD') return fail('CONFLICT', 'The stage is on hold');
  if (operation === 'NOMINATE' && !ctx.actor.isSopOwner && !ctx.actor.isManager) {
    return fail('FORBIDDEN', 'Only the SOP owner or the DSS Manager nominates reviewers');
  }
  if (operation === 'RESPOND' && !ctx.facts.reviews.actorIsReviewer) {
    return fail('FORBIDDEN', 'You are not a reviewer of this draft');
  }
  return null;
}

/** BR-09: stage 6 runs only when stages 4 and 5 are done (or skipped), where they apply (C-08). */
function publishGate(state: WorkflowState, ctx: MachineContext): string | null {
  for (const key of ['CLIENT_CONFIRMATION', 'SITE_ACKNOWLEDGEMENT'] as const) {
    const stage = ctx.snapshot.stages.find((s) => s.key === key);
    if (!stage) continue;
    const task = state.tasks.find((t) => t.stageNo === stage.stageNo);
    if (task?.status !== 'COMPLETED' && task?.status !== 'SKIPPED') {
      return `Stage ${stage.stageNo} must be completed before publishing`;
    }
  }
  return null;
}

/** Applies one action to the current stage. */
export function applyAction(
  state: WorkflowState,
  action: WorkflowAction,
  ctx: MachineContext,
): MachineResult {
  const blocked = guard(state, action.type, ctx);
  if (blocked) return blocked;
  const reason = action.reason?.trim() || null;
  if (actionNeedsReason(action.type) && !reason) return fail('INVALID', 'Give a reason');

  const { stage, task, index } = currentOf(state, ctx)!;
  const nowIso = ctx.now.toISOString();
  const event = (to: StageStatus | null, extra: Partial<WorkflowEvent> = {}): WorkflowEvent => ({
    action: action.type,
    stageNo: stage.stageNo,
    draftNo: state.draftNo,
    fromStatus: task.status,
    toStatus: to,
    outcome: null,
    reason,
    ...extra,
  });
  const replaceTask = (next: TaskState): TaskState[] =>
    state.tasks.map((t) => (t.stageNo === next.stageNo ? next : t));
  /** Closing a task while waiting or on hold also closes that interval. */
  const closeIntervals = (t: TaskState): WorkflowEffect[] =>
    t.status === 'ON_HOLD'
      ? [{ type: 'INTERVAL_CLOSE', kind: 'HOLD', stageNo: t.stageNo, draftNo: t.draftNo }]
      : t.status === 'AWAITING_INPUT'
        ? [{ type: 'INTERVAL_CLOSE', kind: 'AWAITING', stageNo: t.stageNo, draftNo: t.draftNo }]
        : [];

  /** BR-07, A-26: back to stage 1 as the next draft; every later stage runs again. */
  const sendBack = (
    outcome: string | null,
    comment: string | null,
    details: StageDetails | null = null,
  ): MachineResult => {
    const closed: TaskState = {
      ...changeStatus(task, 'REWORK_REQUIRED', ctx),
      completedAt: nowIso,
      completedById: ctx.actor.userId,
      outcome,
      comment,
      details,
    };
    const draftNo = state.draftNo + 1;
    const first = startTask(ctx.snapshot.stages[0], draftNo, ctx);
    return {
      ok: true,
      state: {
        ...state,
        draftNo,
        currentStageNo: first.stageNo,
        tasks: [first],
      },
      touched: [closed, first],
      effects: [
        ...closeIntervals(task),
        { type: 'NEW_DRAFT', draftNo },
        { type: 'DOCUMENT_STATUS', status: 'DRAFT' },
      ],
      event: event('REWORK_REQUIRED', { outcome, reason: reason ?? comment }),
    };
  };

  /** Closes the current stage and starts the next one, or ends the workflow. */
  const moveOn = (closed: TaskState, ev: WorkflowEvent): MachineResult => {
    const effects: WorkflowEffect[] = [...closeIntervals(task)];
    let published = state.published;
    if (stage.key === 'DEVELOPMENT')
      effects.push({ type: 'DOCUMENT_STATUS', status: 'IN_APPROVAL' });
    if (stage.key === 'PUBLISH' && closed.status === 'COMPLETED') {
      effects.push({ type: 'PUBLISH' });
      published = true;
    }
    const nextStage = ctx.snapshot.stages[index + 1];
    if (!nextStage) {
      effects.push({ type: 'COMPLETED' });
      return {
        ok: true,
        state: {
          ...state,
          status: 'COMPLETED',
          currentStageNo: null,
          published,
          tasks: replaceTask(closed),
        },
        touched: [closed],
        effects,
        event: ev,
      };
    }
    const started = startTask(nextStage, state.draftNo, ctx);
    return {
      ok: true,
      state: {
        ...state,
        currentStageNo: nextStage.stageNo,
        published,
        tasks: [...replaceTask(closed), started],
      },
      touched: [closed, started],
      effects,
      event: ev,
    };
  };

  switch (action.type) {
    case 'COMPLETE': {
      const outcome = STAGE_OUTCOMES[stage.key].find((o) => o.key === action.outcome);
      if (!outcome) {
        return fail('INVALID', `Choose the result of stage ${stage.stageNo}`);
      }
      const comment = action.comment?.trim() || null;
      if (outcome.needsComment && !comment) {
        return fail('INVALID', `"${outcome.label}" needs a comment`);
      }
      if (outcome.needsDocument && !ctx.facts.draftHasDocument) {
        return fail('INVALID', 'Upload the SOP document of this draft first');
      }
      const general = ctx.snapshot.definitionKey === WORKFLOW_KEYS.SOP_GENERAL;
      const evidence = evidenceNeeded(stage.key, outcome.key, general);
      if (evidence && !ctx.facts.evidenceStages.includes(stage.stageNo)) {
        return fail('INVALID', evidence);
      }
      const checked = checkStageDetails(stage.key, general, action.details, ctx.now);
      if (!checked.ok) return fail('INVALID', checked.message);
      if (stage.key === 'REVIEW') {
        const { nominated, responded } = ctx.facts.reviews;
        if (nominated === 0) return fail('INVALID', 'Nominate at least one reviewer first');
        if (responded < nominated) {
          return fail(
            'CONFLICT',
            'Every reviewer must answer first. Remove a reviewer who will not answer, or record an answer given outside the system',
          );
        }
      }
      if (stage.key === 'PUBLISH') {
        const gate = publishGate(state, ctx);
        if (gate) return fail('CONFLICT', gate);
      }
      if (outcome.returns) return sendBack(outcome.key, comment, checked.details);
      const closed: TaskState = {
        ...changeStatus(task, 'COMPLETED', ctx),
        completedAt: nowIso,
        completedById: ctx.actor.userId,
        outcome: outcome.key,
        comment,
        details: checked.details,
      };
      return moveOn(closed, event('COMPLETED', { outcome: outcome.key, reason: comment }));
    }
    case 'RETURN':
      return sendBack(null, reason);
    case 'SKIP': {
      const closed: TaskState = {
        ...changeStatus(task, 'SKIPPED', ctx),
        completedAt: nowIso,
        completedById: ctx.actor.userId,
        comment: reason,
      };
      return moveOn(closed, event('SKIPPED'));
    }
    case 'AWAIT_INPUT': {
      const next = changeStatus(task, 'AWAITING_INPUT', ctx);
      return {
        ok: true,
        state: { ...state, tasks: replaceTask(next) },
        touched: [next],
        effects: [
          {
            type: 'INTERVAL_OPEN',
            kind: 'AWAITING',
            stageNo: task.stageNo,
            draftNo: task.draftNo,
            reason,
          },
        ],
        event: event('AWAITING_INPUT'),
      };
    }
    case 'INPUT_RECEIVED': {
      const next = changeStatus(task, 'IN_PROGRESS', ctx);
      return {
        ok: true,
        state: { ...state, tasks: replaceTask(next) },
        touched: [next],
        effects: [
          {
            type: 'INTERVAL_CLOSE',
            kind: 'AWAITING',
            stageNo: task.stageNo,
            draftNo: task.draftNo,
          },
        ],
        event: event('IN_PROGRESS', { reason: action.comment?.trim() || null }),
      };
    }
    case 'HOLD': {
      const next: TaskState = {
        ...changeStatus(task, 'ON_HOLD', ctx),
        statusBeforeHold: task.status as 'IN_PROGRESS' | 'AWAITING_INPUT',
      };
      return {
        ok: true,
        state: { ...state, tasks: replaceTask(next) },
        touched: [next],
        effects: [
          ...closeIntervals(task),
          {
            type: 'INTERVAL_OPEN',
            kind: 'HOLD',
            stageNo: task.stageNo,
            draftNo: task.draftNo,
            reason,
          },
        ],
        event: event('ON_HOLD'),
      };
    }
    case 'RESUME': {
      const back = task.statusBeforeHold ?? 'IN_PROGRESS';
      const next: TaskState = { ...changeStatus(task, back, ctx), statusBeforeHold: null };
      const effects: WorkflowEffect[] = [
        { type: 'INTERVAL_CLOSE', kind: 'HOLD', stageNo: task.stageNo, draftNo: task.draftNo },
      ];
      if (back === 'AWAITING_INPUT') {
        effects.push({
          type: 'INTERVAL_OPEN',
          kind: 'AWAITING',
          stageNo: task.stageNo,
          draftNo: task.draftNo,
          reason: 'Still awaiting input after the hold',
        });
      }
      return {
        ok: true,
        state: { ...state, tasks: replaceTask(next) },
        touched: [next],
        effects,
        event: event(back, { reason: action.comment?.trim() || null }),
      };
    }
    case 'REQUEST_CANCEL':
      return {
        ok: true,
        state: {
          ...state,
          cancelRequest: { reason: reason!, byUserId: ctx.actor.userId, at: nowIso },
        },
        touched: [],
        effects: [],
        event: event(task.status),
      };
    case 'REJECT_CANCEL':
      return {
        ok: true,
        state: { ...state, cancelRequest: null },
        touched: [],
        effects: [],
        event: event(task.status),
      };
    case 'APPROVE_CANCEL': {
      const closed: TaskState = {
        ...changeStatus(task, 'CANCELLED', ctx),
        completedAt: nowIso,
        completedById: ctx.actor.userId,
      };
      return {
        ok: true,
        state: {
          ...state,
          status: 'CANCELLED',
          currentStageNo: null,
          tasks: replaceTask(closed),
        },
        touched: [closed],
        effects: [...closeIntervals(task), { type: 'CANCELLED' }],
        event: event('CANCELLED', {
          reason: action.comment?.trim() || state.cancelRequest?.reason || null,
        }),
      };
    }
  }
}

/** BRS 5.3 SLA indicator. */
export const SLA_INDICATORS = ['ON_TRACK', 'DUE_SOON', 'OVER_SLA'] as const;
export type SlaIndicator = (typeof SLA_INDICATORS)[number];

export const SLA_INDICATOR_LABELS: Record<SlaIndicator, string> = {
  ON_TRACK: 'On track',
  DUE_SOON: 'Due soon',
  OVER_SLA: 'Over SLA',
};

/** On track, due soon (within dueSoonDays SLA days, C-10) or over SLA; null for a closed task. */
export function slaIndicator(
  task: Pick<TaskState, 'status' | 'dueAt' | 'pausedRemainingSeconds'>,
  now: Date,
  dueSoonDays: number,
  calendar: CalendarOptions,
): SlaIndicator | null {
  if (!isOpenStageStatus(task.status) || !task.dueAt) return null;
  const dueSoonSeconds = dueSoonDays * DAY_SECONDS;
  if (task.pausedRemainingSeconds !== null) {
    if (task.pausedRemainingSeconds <= 0) return 'OVER_SLA';
    return task.pausedRemainingSeconds <= dueSoonSeconds ? 'DUE_SOON' : 'ON_TRACK';
  }
  const due = new Date(task.dueAt);
  if (now > due) return 'OVER_SLA';
  return workingMsBetween(now, due, calendar) / 1000 <= dueSoonSeconds ? 'DUE_SOON' : 'ON_TRACK';
}

/**
 * The stage teams a person may act for on one SOP (BR-15):
 * DSS for DSS members and the DSS Manager; MBD for the client's MBD owner (A-28);
 * OPS for the Site Head of the SOP's warehouse only (C-03). Team managers and
 * reviewers act on no stage here (B-14; reviewers respond in stage 3, Step 7).
 */
export function stageTeamsFor(input: {
  roles: readonly string[];
  teamKey: string;
  isClientMbdOwner: boolean;
  isWarehouseSiteHead: boolean;
}): StageTeam[] {
  const teams: StageTeam[] = [];
  if (
    input.teamKey === 'DSS' &&
    (input.roles.includes('DSS_MEMBER') || input.roles.includes('DSS_MANAGER'))
  ) {
    teams.push('DSS');
  }
  if (input.roles.includes('MBD_MEMBER') && input.isClientMbdOwner) teams.push('MBD');
  if (input.isWarehouseSiteHead) teams.push('OPS');
  return teams;
}
