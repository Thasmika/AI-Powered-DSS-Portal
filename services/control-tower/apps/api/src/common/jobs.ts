import type { Prisma } from '@dss/db';
import { JOB_TYPES, type SendPasswordLinkPayload } from '@dss/shared';
import type { Db } from '../audit/audit.service.js';

/**
 * Puts work in the queue for the worker. Pass the transaction client so the
 * job is only queued if the change that needs it is saved.
 */
export async function queuePasswordLink(db: Db, payload: SendPasswordLinkPayload): Promise<void> {
  await db.job.create({
    data: {
      type: JOB_TYPES.AUTH_SEND_PASSWORD_LINK,
      payload: payload as unknown as Prisma.InputJsonValue,
    },
  });
}
