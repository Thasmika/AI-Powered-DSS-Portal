import { z } from 'zod';
import type { StageTeam } from './workflow/definitions.js';
import type { SlaIndicator, StageStatus } from './workflow/machine.js';

/**
 * My Tasks and the team queue (Step 8). A task is the current open stage of a running
 * workflow, or a stage 3 review someone was asked for and has not answered yet.
 */
export type TaskKind = 'STAGE' | 'REVIEW';

export interface TaskView {
  kind: TaskKind;
  stageTaskId: number;
  workflowId: number;
  /** The workflow's rowVersion, named by a reassignment (A-25). */
  rowVersion: number;
  sopId: number;
  sopCode: string;
  sopTitle: string;
  warehouseCode: string;
  clientCode: string | null;
  stageNo: number;
  stageName: string;
  teamKey: StageTeam;
  status: StageStatus;
  assignee: { id: number; fullName: string } | null;
  dueAt: string | null;
  sla: SlaIndicator | null;
  /** SLA days past the due date, rounded down; 0 when not overdue. */
  daysOverdue: number;
  /** Where the work is done: the workflow panel of the SOP. */
  link: string;
}

export interface TaskListView {
  tasks: TaskView[];
  /** The team shown, for the team queue. */
  teamKey: StageTeam | null;
  /** Teams this person may open in the team queue. */
  teams: StageTeam[];
  /** The DSS Manager reassigns (B-14); everyone else, team managers included, only reads. */
  canReassign: boolean;
}

/** Overdue first (most overdue on top), then by due date, then tasks without one. */
export function compareTasks(a: TaskView, b: TaskView): number {
  const overA = a.sla === 'OVER_SLA' ? 1 : 0;
  const overB = b.sla === 'OVER_SLA' ? 1 : 0;
  if (overA !== overB) return overB - overA;
  if (a.daysOverdue !== b.daysOverdue) return b.daysOverdue - a.daysOverdue;
  if (a.dueAt && b.dueAt && a.dueAt !== b.dueAt) return a.dueAt < b.dueAt ? -1 : 1;
  if (a.dueAt && !b.dueAt) return -1;
  if (!a.dueAt && b.dueAt) return 1;
  return a.stageTaskId - b.stageTaskId;
}

export const reassignTaskRequestSchema = z.strictObject({
  rowVersion: z.number().int().min(0),
  assigneeUserId: z.number({ error: 'Choose the new assignee' }).int().positive(),
  reason: z
    .string()
    .trim()
    .min(1, 'Enter why the task is reassigned')
    .max(1000, 'Keep the reason under 1000 characters'),
});
export type ReassignTaskRequest = z.infer<typeof reassignTaskRequestSchema>;

export interface AssigneeCandidate {
  id: number;
  fullName: string;
  email: string;
}

export const TASK_AUDIT_ACTIONS = { REASSIGNED: 'TASK_REASSIGNED' } as const;
