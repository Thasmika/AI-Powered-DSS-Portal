import { generateWeeklyReport } from '@dss/server';
import { weeklyReportPayloadSchema } from '@dss/shared';
import { logger } from '../logger.js';
import type { JobContext } from './context.js';

/**
 * reports.weekly (Step 9): makes the department-wide weekly management PDF on the day and hour
 * in the settings, keeps it in the file store, and tells the recipients with a notice and an
 * e-mail that links to it (B-08).
 */
export async function weeklyReport(payload: unknown, context: JobContext): Promise<void> {
  const { weekEnding } = weeklyReportPayloadSchema.parse(payload);
  const result = await generateWeeklyReport(context.prisma, context.fileStore, weekEnding);
  if (result.created) logger.info(`Weekly management PDF for ${weekEnding} is ready`);
}
