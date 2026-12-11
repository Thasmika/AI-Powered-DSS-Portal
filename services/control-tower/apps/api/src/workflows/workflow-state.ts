import type { Prisma } from '@dss/db';
import type {
  StageDetails,
  StageKey,
  TaskState,
  WorkflowSnapshot,
  WorkflowState,
} from '@dss/shared';

/** Converts between database rows and the plain state the machine works on. */

type TaskRow = Prisma.StageTaskGetPayload<object>;
type WorkflowRow = Prisma.WorkflowGetPayload<object>;

const iso = (date: Date | null): string | null => date?.toISOString() ?? null;
const date = (value: string | null): Date | null => (value ? new Date(value) : null);

export function snapshotOf(row: Pick<WorkflowRow, 'snapshot'>): WorkflowSnapshot {
  return row.snapshot as unknown as WorkflowSnapshot;
}

export function stageOf(snapshot: WorkflowSnapshot, stageNo: number | null) {
  return snapshot.stages.find((s) => s.stageNo === stageNo) ?? null;
}

export function stageKeyIn(snapshot: WorkflowSnapshot, stageNo: number | null): StageKey | null {
  return stageOf(snapshot, stageNo)?.key ?? null;
}

export function taskState(row: TaskRow): TaskState {
  return {
    stageNo: row.stageNo,
    draftNo: row.draftNo,
    status: row.status,
    assigneeUserId: row.assigneeUserId,
    startedAt: iso(row.startedAt),
    dueAt: iso(row.dueAt),
    completedAt: iso(row.completedAt),
    completedById: row.completedById,
    outcome: row.outcome,
    comment: row.comment,
    details: (row.details as StageDetails | null) ?? null,
    statusChangedAt: iso(row.statusChangedAt),
    holdSeconds: row.holdSeconds,
    awaitingSeconds: row.awaitingSeconds,
    pausedRemainingSeconds: row.pausedRemainingSeconds,
    statusBeforeHold:
      row.statusBeforeHold === 'IN_PROGRESS' || row.statusBeforeHold === 'AWAITING_INPUT'
        ? row.statusBeforeHold
        : null,
  };
}

/** The columns of a stage task that the machine owns. */
export function taskData(task: TaskState) {
  return {
    stageNo: task.stageNo,
    draftNo: task.draftNo,
    status: task.status,
    assigneeUserId: task.assigneeUserId,
    startedAt: date(task.startedAt),
    dueAt: date(task.dueAt),
    completedAt: date(task.completedAt),
    completedById: task.completedById,
    outcome: task.outcome,
    comment: task.comment,
    // Details are written once, when the stage closes, so a null never has to clear a value.
    details: task.details ? (task.details as Prisma.InputJsonObject) : undefined,
    statusChangedAt: date(task.statusChangedAt),
    holdSeconds: task.holdSeconds,
    awaitingSeconds: task.awaitingSeconds,
    pausedRemainingSeconds: task.pausedRemainingSeconds,
    statusBeforeHold: task.statusBeforeHold,
  };
}

export function workflowState(row: WorkflowRow & { tasks: TaskRow[] }): WorkflowState {
  return {
    status: row.status,
    draftNo: row.draftNo,
    currentStageNo: row.currentStageNo,
    published: row.published,
    cancelRequest:
      row.cancelRequestedAt && row.cancelRequestedById !== null
        ? {
            reason: row.cancelReason ?? '',
            byUserId: row.cancelRequestedById,
            at: row.cancelRequestedAt.toISOString(),
          }
        : null,
    tasks: row.tasks
      .filter((t) => t.draftNo === row.draftNo)
      .sort((a, b) => a.stageNo - b.stageNo)
      .map(taskState),
  };
}
