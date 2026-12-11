import type { VersionReason } from '../sop.js';
import { z } from 'zod';
import { VERSION_REASONS } from '../sop.js';
import type { StageKey, StageTeam } from './definitions.js';
import type {
  SlaIndicator,
  StageOutcome,
  StageStatus,
  WorkflowActionType,
  WorkflowStatus,
} from './machine.js';
import type { ReviewView } from './reviews.js';
import type { StageDetailField, StageDetails } from './stage-details.js';

/** BR-03: why a new version starts. NEW_SOP and IMPORTED are set by the system only. */
export const START_REASONS = VERSION_REASONS.filter(
  (r): r is Exclude<VersionReason, 'NEW_SOP' | 'IMPORTED'> => r !== 'NEW_SOP' && r !== 'IMPORTED',
);

export const startWorkflowRequestSchema = z.strictObject({
  /** Needed when a new version is started from the Active one; the first version has NEW_SOP. */
  reason: z.enum(START_REASONS).optional(),
  reasonNote: z.string().trim().max(500).optional(),
});
export type StartWorkflowRequest = z.infer<typeof startWorkflowRequestSchema>;

export interface StageTaskView {
  draftNo: number;
  status: StageStatus;
  assignee: { id: number; fullName: string } | null;
  startedAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  completedBy: string | null;
  outcome: string | null;
  outcomeLabel: string | null;
  comment: string | null;
  details: StageDetails | null;
  holdSeconds: number;
  awaitingSeconds: number;
  sla: SlaIndicator | null;
}

export interface WorkflowStageView {
  stageNo: number;
  key: StageKey;
  name: string;
  teamKey: StageTeam;
  slaDays: number;
  evidence: string;
  /** The fields "Complete" asks for on this stage (stage-details.ts). */
  detailFields: StageDetailField[];
  /** The task on the current draft; null when the stage has not started on it. */
  task: StageTaskView | null;
}

export interface StageEventView {
  id: number;
  occurredAt: string;
  action: string;
  stageNo: number | null;
  stageName: string | null;
  draftNo: number;
  fromStatus: StageStatus | null;
  toStatus: StageStatus | null;
  outcome: string | null;
  reason: string | null;
  actor: string | null;
}

export interface AvailableActionView {
  type: WorkflowActionType;
  label: string;
  needsReason: boolean;
  outcomes: readonly StageOutcome[];
}

export interface WorkflowView {
  id: number;
  status: WorkflowStatus;
  versionCode: string;
  reason: VersionReason;
  draftNo: number;
  draftCode: string;
  currentStageNo: number | null;
  published: boolean;
  rowVersion: number;
  definition: { key: string; version: number };
  startedAt: string;
  startedBy: string;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelRequest: { reason: string; by: string; at: string } | null;
  stages: WorkflowStageView[];
  history: StageEventView[];
  /** What the person looking at the page may do now. */
  actions: AvailableActionView[];
  /** Stage 3 reviews of every draft, newest draft first; earlier comments stay visible (C-06). */
  reviews: ReviewView[];
  review: {
    canNominate: boolean;
    /** The person's own nomination on the current draft, when they may respond to it. */
    myNominationId: number | null;
  };
}

/** The register column "stage": where the open workflow is (FR-SOP-05, FR-SOP-22). */
export interface SopStageSummary {
  stageNo: number;
  name: string;
  teamKey: StageTeam;
  status: StageStatus;
  assignee: string | null;
  dueAt: string | null;
  sla: SlaIndicator | null;
}

/** Audit actions written to the SOP history for each workflow action. */
export const WORKFLOW_AUDIT_ACTIONS: Record<WorkflowActionType | 'STARTED', string> = {
  STARTED: 'WORKFLOW_STARTED',
  COMPLETE: 'STAGE_COMPLETED',
  RETURN: 'STAGE_RETURNED',
  AWAIT_INPUT: 'STAGE_AWAITING_INPUT',
  INPUT_RECEIVED: 'STAGE_INPUT_RECEIVED',
  HOLD: 'STAGE_HELD',
  RESUME: 'STAGE_RESUMED',
  SKIP: 'STAGE_SKIPPED',
  REQUEST_CANCEL: 'CANCEL_REQUESTED',
  APPROVE_CANCEL: 'WORKFLOW_CANCELLED',
  REJECT_CANCEL: 'CANCEL_REFUSED',
};
