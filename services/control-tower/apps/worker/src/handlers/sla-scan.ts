import { runSlaScan } from '@dss/server';
import { logger } from '../logger.js';
import type { JobContext } from './context.js';

/** notifications.sla-scan, every 15 minutes (C-10): the rules live in @dss/server. */
export async function slaScan(_payload: unknown, context: JobContext): Promise<void> {
  const result = await runSlaScan(context.prisma);
  if (result.inApp > 0 || result.emails > 0) {
    logger.info(
      `SLA scan: ${result.tasks} open stage(s), ${result.inApp} in-app notice(s), ${result.emails} e-mail(s) queued`,
    );
  }
}
