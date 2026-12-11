import { SESSION_RETENTION_DAYS } from '@dss/shared';
import { logger } from '../logger.js';
import type { JobContext } from './context.js';

/**
 * sessions.cleanup, daily (follow-up from 11.4): removes sessions that ended, or expired,
 * more than 90 days ago. Sign-ins and sign-outs stay in the audit log.
 */
export async function sessionCleanup(_payload: unknown, context: JobContext): Promise<void> {
  const cutoff = new Date(Date.now() - SESSION_RETENTION_DAYS * 86_400_000);
  const removed = await context.prisma.session.deleteMany({
    where: { OR: [{ endedAt: { lt: cutoff } }, { endedAt: null, expiresAt: { lt: cutoff } }] },
  });
  if (removed.count > 0) logger.info(`Session cleanup: removed ${removed.count} old session(s)`);
}
