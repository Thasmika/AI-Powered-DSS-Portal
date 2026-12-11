import { z } from 'zod';
import { dateKeyOf } from '../sla-calendar.js';
import type { StageKey } from './definitions.js';

/**
 * What a stage records besides its result (BRS 5.2 evidence column, Step 7): the agreement
 * reference of stage 2, the client dates of stage 4, the acknowledgement of stage 5 (C-04)
 * and the addendum of stage 7. Dates are calendar days in Sri Lanka time, "YYYY-MM-DD".
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-17');

export const stageDetailsSchema = z.strictObject({
  agreementReference: z.string().trim().max(200).optional(),
  sentOn: day.optional(),
  respondedOn: day.optional(),
  acknowledgedName: z.string().trim().max(120).optional(),
  acknowledgedOn: day.optional(),
  addendumReference: z.string().trim().max(200).optional(),
  addendumDate: day.optional(),
});
export type StageDetails = z.infer<typeof stageDetailsSchema>;
export type StageDetailField = keyof StageDetails;

export const STAGE_DETAIL_LABELS: Record<StageDetailField, string> = {
  agreementReference: 'Agreement reference (clause or section)',
  sentOn: 'Date sent to the client',
  respondedOn: 'Date of the client response',
  acknowledgedName: 'Acknowledged by (name)',
  acknowledgedOn: 'Date of acknowledgement',
  addendumReference: 'Addendum reference',
  addendumDate: 'Addendum date',
};

export const DATE_DETAIL_FIELDS: readonly StageDetailField[] = [
  'sentOn',
  'respondedOn',
  'acknowledgedOn',
  'addendumDate',
];

/**
 * The fields a stage records; all of them are required when the stage is completed.
 * A General SOP has no agreement: its stage 2 attaches a reference file instead (A-09).
 */
export function stageDetailFields(stageKey: StageKey, general: boolean): StageDetailField[] {
  switch (stageKey) {
    case 'VALIDATION':
      return general ? [] : ['agreementReference'];
    case 'CLIENT_CONFIRMATION':
      return ['sentOn', 'respondedOn'];
    case 'SITE_ACKNOWLEDGEMENT':
      return ['acknowledgedName', 'acknowledgedOn'];
    case 'ADDENDUM':
      return ['addendumReference', 'addendumDate'];
    default:
      return [];
  }
}

function isRealDay(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Checks the details of a stage being completed and keeps only the fields of that stage.
 * Dates must be real days, not in the future, and the client response not before it was sent.
 */
export function checkStageDetails(
  stageKey: StageKey,
  general: boolean,
  details: StageDetails | undefined,
  now: Date,
): { ok: true; details: StageDetails | null } | { ok: false; message: string } {
  const fields = stageDetailFields(stageKey, general);
  if (fields.length === 0) return { ok: true, details: null };
  const today = dateKeyOf(now);
  const kept: StageDetails = {};
  for (const field of fields) {
    const value = details?.[field]?.trim();
    const label = STAGE_DETAIL_LABELS[field];
    if (!value) return { ok: false, message: `Fill in "${label}"` };
    if (DATE_DETAIL_FIELDS.includes(field)) {
      if (!isRealDay(value)) return { ok: false, message: `"${label}" is not a real date` };
      if (value > today) return { ok: false, message: `"${label}" cannot be in the future` };
    }
    kept[field] = value;
  }
  if (kept.sentOn && kept.respondedOn && kept.respondedOn < kept.sentOn) {
    return { ok: false, message: 'The client cannot respond before the SOP was sent' };
  }
  return { ok: true, details: kept };
}
