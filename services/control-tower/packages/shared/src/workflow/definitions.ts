import { z } from 'zod';
import type { SopLevel } from '../sop.js';

/**
 * Workflow configuration (PLT-03, BRS 5.2). Stages, owning teams, SLA days, evidence,
 * which stages apply and which may send work back are data, edited on the Workflows
 * screen. What each stage does (its outcomes) is code, keyed by the stage key.
 */

export const STAGE_KEYS = [
  'DEVELOPMENT',
  'VALIDATION',
  'REVIEW',
  'CLIENT_CONFIRMATION',
  'SITE_ACKNOWLEDGEMENT',
  'PUBLISH',
  'ADDENDUM',
] as const;
export type StageKey = (typeof STAGE_KEYS)[number];

/** The teams that own stages (BRS 2.2). */
export const STAGE_TEAMS = ['DSS', 'MBD', 'OPS'] as const;
export type StageTeam = (typeof STAGE_TEAMS)[number];

export const WORKFLOW_KEYS = { SOP_CLIENT: 'SOP_CLIENT', SOP_GENERAL: 'SOP_GENERAL' } as const;
export type WorkflowKey = (typeof WORKFLOW_KEYS)[keyof typeof WORKFLOW_KEYS];

export function workflowKeyFor(level: SopLevel): WorkflowKey {
  return level === 'CLIENT' ? WORKFLOW_KEYS.SOP_CLIENT : WORKFLOW_KEYS.SOP_GENERAL;
}

export interface StageConfig {
  stageNo: number;
  key: StageKey;
  name: string;
  teamKey: StageTeam;
  /** SLA days (C-20). BRS placeholders until the business confirms them (B-04). */
  slaDays: number;
  /** The exit evidence, as text shown on the stage. */
  evidence: string;
  applies: boolean;
  /** The stage may send the SOP back to stage 1 with a reason (FR-SOP-14, A-26). */
  allowReturn: boolean;
}

/** BRS 5.2 with the placeholder SLA values 7, 3, 5, 10, 3, 2, 7. */
const BRS_STAGES: readonly Omit<StageConfig, 'applies'>[] = [
  {
    stageNo: 1,
    key: 'DEVELOPMENT',
    name: 'SOP master and development',
    teamKey: 'DSS',
    slaDays: 7,
    evidence: 'Current SOP file linked to the warehouse and client; draft version created',
    allowReturn: false,
  },
  {
    stageNo: 2,
    key: 'VALIDATION',
    name: 'Validation against agreement',
    teamKey: 'DSS',
    slaDays: 3,
    evidence: 'Validation result: Aligned or Deviation, with notes and agreement reference',
    allowReturn: true,
  },
  {
    stageNo: 3,
    key: 'REVIEW',
    name: 'Internal review',
    teamKey: 'DSS',
    slaDays: 5,
    evidence: 'Review conclusion: Approved, Approved with changes, or Rejected',
    allowReturn: true,
  },
  {
    stageNo: 4,
    key: 'CLIENT_CONFIRMATION',
    name: 'Client confirmation',
    teamKey: 'MBD',
    slaDays: 10,
    evidence: 'Client confirmation uploaded (e-mail or signed document)',
    allowReturn: true,
  },
  {
    stageNo: 5,
    key: 'SITE_ACKNOWLEDGEMENT',
    name: 'Site acknowledgement',
    teamKey: 'OPS',
    slaDays: 3,
    evidence: 'Acknowledgement recorded: name, date, comment',
    allowReturn: true,
  },
  {
    stageNo: 6,
    key: 'PUBLISH',
    name: 'System update and archive',
    teamKey: 'DSS',
    slaDays: 2,
    evidence: 'New version Active; previous version Obsolete and archived',
    allowReturn: false,
  },
  {
    stageNo: 7,
    key: 'ADDENDUM',
    name: 'Addendum update',
    teamKey: 'MBD',
    slaDays: 7,
    evidence: 'Addendum reference, date and file linked to the new version',
    allowReturn: false,
  },
];

/** General SOPs have no client, so no client confirmation and no addendum (B-06, C-08). */
const CLIENT_ONLY_STAGES: readonly StageKey[] = ['CLIENT_CONFIRMATION', 'ADDENDUM'];
/** Stages every workflow needs: the draft and the publish. */
const REQUIRED_STAGES: readonly StageKey[] = ['DEVELOPMENT', 'PUBLISH'];
/** A return is never possible from these: there is no earlier stage, or the version is live. */
const NO_RETURN_STAGES: readonly StageKey[] = ['DEVELOPMENT', 'PUBLISH', 'ADDENDUM'];

export interface WorkflowDefinitionSeed {
  key: WorkflowKey;
  name: string;
  stages: StageConfig[];
}

export const DEFAULT_WORKFLOW_DEFINITIONS: readonly WorkflowDefinitionSeed[] = [
  {
    key: WORKFLOW_KEYS.SOP_CLIENT,
    name: 'Client SOP',
    stages: BRS_STAGES.map((s) => ({ ...s, applies: true })),
  },
  {
    key: WORKFLOW_KEYS.SOP_GENERAL,
    name: 'General (warehouse) SOP',
    stages: BRS_STAGES.map((s) => ({ ...s, applies: !CLIENT_ONLY_STAGES.includes(s.key) })),
  },
];

export function stageKeyOf(stageNo: number): StageKey {
  const key = STAGE_KEYS[stageNo - 1];
  if (!key) throw new Error(`No stage ${stageNo}`);
  return key;
}

/** The copy of the configuration kept on each workflow when it starts (A-06). */
export interface WorkflowSnapshot {
  definitionKey: WorkflowKey;
  definitionVersion: number;
  /** BR-14, B-05: whether "Awaiting input" time counts toward the SLA. */
  awaitingCounts: boolean;
  /** Only the stages that apply, in order. */
  stages: Omit<StageConfig, 'applies'>[];
}

export function buildSnapshot(
  definition: { key: WorkflowKey; version: number; stages: readonly StageConfig[] },
  awaitingCounts: boolean,
): WorkflowSnapshot {
  return {
    definitionKey: definition.key,
    definitionVersion: definition.version,
    awaitingCounts,
    stages: [...definition.stages]
      .filter((s) => s.applies)
      .sort((a, b) => a.stageNo - b.stageNo)
      .map((s) => ({
        stageNo: s.stageNo,
        key: s.key,
        name: s.name,
        teamKey: s.teamKey,
        slaDays: s.slaDays,
        evidence: s.evidence,
        allowReturn: s.allowReturn,
      })),
  };
}

const stageEditSchema = z.strictObject({
  stageNo: z.number().int().min(1).max(STAGE_KEYS.length),
  name: z.string().trim().min(3, 'Use 3 to 100 characters').max(100, 'Use 3 to 100 characters'),
  teamKey: z.enum(STAGE_TEAMS),
  slaDays: z
    .number({ error: 'Enter a whole number of days' })
    .int('Enter a whole number of days')
    .min(1, 'Enter 1 to 365 days')
    .max(365, 'Enter 1 to 365 days'),
  evidence: z.string().trim().max(500, 'Use at most 500 characters'),
  applies: z.boolean(),
  allowReturn: z.boolean(),
});

export const updateWorkflowDefinitionRequestSchema = z.strictObject({
  stages: z.array(stageEditSchema).length(STAGE_KEYS.length),
});
export type UpdateWorkflowDefinitionRequest = z.infer<typeof updateWorkflowDefinitionRequestSchema>;

/** Rules a saved definition must keep; returns problems as { field, message }. */
export function definitionProblems(
  key: WorkflowKey,
  stages: UpdateWorkflowDefinitionRequest['stages'],
): { field: string; message: string }[] {
  const problems: { field: string; message: string }[] = [];
  const numbers = stages.map((s) => s.stageNo).sort((a, b) => a - b);
  if (numbers.some((n, i) => n !== i + 1)) {
    problems.push({ field: 'stages', message: 'Send each stage 1 to 7 once' });
    return problems;
  }
  stages.forEach((stage, index) => {
    const stageKey = stageKeyOf(stage.stageNo);
    const at = (field: string) => `stages.${index}.${field}`;
    if (REQUIRED_STAGES.includes(stageKey) && !stage.applies) {
      problems.push({ field: at('applies'), message: `Stage ${stage.stageNo} always applies` });
    }
    if (
      key === WORKFLOW_KEYS.SOP_GENERAL &&
      CLIENT_ONLY_STAGES.includes(stageKey) &&
      stage.applies
    ) {
      problems.push({
        field: at('applies'),
        message: `Stage ${stage.stageNo} needs a client, so it cannot apply to General SOPs`,
      });
    }
    if (NO_RETURN_STAGES.includes(stageKey) && stage.allowReturn) {
      problems.push({
        field: at('allowReturn'),
        message: `Stage ${stage.stageNo} cannot send an SOP back`,
      });
    }
  });
  return problems;
}

export interface StageDefinitionView extends StageConfig {
  /** Fixed rules the screen shows as switched off. */
  appliesLocked: boolean;
  returnLocked: boolean;
}

export interface WorkflowDefinitionView {
  key: WorkflowKey;
  name: string;
  version: number;
  updatedAt: string;
  updatedBy: string | null;
  stages: StageDefinitionView[];
}

export function lockedFlags(
  key: WorkflowKey,
  stageKey: StageKey,
): { appliesLocked: boolean; returnLocked: boolean } {
  return {
    appliesLocked:
      REQUIRED_STAGES.includes(stageKey) ||
      (key === WORKFLOW_KEYS.SOP_GENERAL && CLIENT_ONLY_STAGES.includes(stageKey)),
    returnLocked: NO_RETURN_STAGES.includes(stageKey),
  };
}
