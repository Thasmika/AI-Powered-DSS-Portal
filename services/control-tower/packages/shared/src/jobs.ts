import { z } from 'zod';

/** Every job type the worker understands. Add new types here first. */
export const JOB_TYPES = {
  SYSTEM_PING: 'system.ping',
  AUTH_SEND_PASSWORD_LINK: 'auth.send-password-link',
  FILE_SCAN: 'files.scan',
  IMPORT_DRY_RUN: 'imports.dry-run',
  FILE_ARCHIVE: 'files.archive',
  NOTIFICATION_EMAIL: 'notifications.email',
  SLA_SCAN: 'notifications.sla-scan',
  SESSION_CLEANUP: 'sessions.cleanup',
  WEEKLY_REPORT: 'reports.weekly',
} as const;

/**
 * Jobs the worker schedules itself (Step 8). One job per time slot: the slot is part of the
 * dedupe key, so several workers, or a restart, never create the same run twice.
 */
export const RECURRING_JOBS: readonly { type: JobType; everyMinutes: number }[] = [
  { type: 'notifications.sla-scan', everyMinutes: 15 },
  { type: 'sessions.cleanup', everyMinutes: 24 * 60 },
];

/** The start of the slot that contains `now` and its dedupe key. */
export function recurringSlot(
  type: string,
  everyMinutes: number,
  now: Date,
): { runAt: Date; dedupeKey: string } {
  const size = everyMinutes * 60_000;
  const runAt = new Date(Math.floor(now.getTime() / size) * size);
  return { runAt, dedupeKey: `${type}:${runAt.toISOString()}` };
}

/** Ended or expired sessions are removed this many days later (follow-up from 11.4). */
export const SESSION_RETENTION_DAYS = 90;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];

/**
 * Payload of auth.send-password-link (Step 2 guide 9.1, 9.5).
 * It never contains the link code: the worker creates the code when it sends the e-mail (N-03).
 */
export const sendPasswordLinkPayloadSchema = z.strictObject({
  userId: z.number().int().positive(),
  purpose: z.enum(['INVITE', 'RESET']),
  /** Who asked for it; empty when the person asked for a reset themselves. */
  requestedById: z.number().int().positive().nullable(),
});

export type SendPasswordLinkPayload = z.infer<typeof sendPasswordLinkPayloadSchema>;

/** Payload of files.scan: the stored file to check for viruses. */
export const fileScanPayloadSchema = z.strictObject({
  fileId: z.number().int().positive(),
});

export type FileScanPayload = z.infer<typeof fileScanPayloadSchema>;

/** Payload of imports.dry-run: the import batch to check (C-11). */
export const importDryRunPayloadSchema = z.strictObject({
  batchId: z.number().int().positive(),
});

export type ImportDryRunPayload = z.infer<typeof importDryRunPayloadSchema>;

/**
 * Payload of files.archive (BR-10): the version just published. Older SOP documents of
 * the SOP move to the Obsolete folder after the publish transaction (A-07).
 */
export const fileArchivePayloadSchema = z.strictObject({
  versionId: z.number().int().positive(),
});

export type FileArchivePayload = z.infer<typeof fileArchivePayloadSchema>;

/** Payload of reports.weekly: the Sri Lanka day the report week ends on (weeklySlot). */
export const weeklyReportPayloadSchema = z.strictObject({
  weekEnding: z.iso.date(),
});

export type WeeklyReportPayload = z.infer<typeof weeklyReportPayloadSchema>;
