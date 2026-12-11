import type { PrismaClient } from '@dss/db';
import { insertNew, numberSetting } from '@dss/server';
import { JOB_TYPES, RECURRING_JOBS, recurringSlot, SETTING_KEYS, weeklySlot } from '@dss/shared';

/**
 * Queues the current run of every recurring job (Step 8) and this week's weekly PDF (Step 9).
 * The slot is in the dedupe key, so calling this often, from several workers or after a
 * restart, still makes one job per slot.
 */
export async function ensureRecurringJobs(prisma: PrismaClient, now = new Date()): Promise<number> {
  const [weekday, hour] = await Promise.all([
    numberSetting(prisma, SETTING_KEYS.REPORTS_WEEKLY_DAY),
    numberSetting(prisma, SETTING_KEYS.REPORTS_WEEKLY_HOUR),
  ]);
  const weekly = weeklySlot(now, weekday, hour);
  // One row per slot; a slot already queued is skipped (works on MySQL and SQLite).
  return insertNew(prisma.job, [
    ...RECURRING_JOBS.map(({ type, everyMinutes }) => {
      const slot = recurringSlot(type, everyMinutes, now);
      return { type, payload: {}, runAt: slot.runAt, dedupeKey: slot.dedupeKey, maxAttempts: 1 };
    }),
    {
      type: JOB_TYPES.WEEKLY_REPORT,
      payload: { weekEnding: weekly.weekEnding },
      runAt: weekly.runAt,
      dedupeKey: weekly.dedupeKey,
      maxAttempts: 3,
    },
  ]);
}
