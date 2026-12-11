import { JOB_TYPES, sendPasswordLinkPayloadSchema } from '@dss/shared';
import { issuePasswordLink } from '../auth/password-links.js';
import { logger } from '../logger.js';
import { inviteMessage, resetMessage } from '../mail/templates.js';
import type { JobContext } from './context.js';

/**
 * auth.send-password-link (Step 2 guide 9.1, 9.5): creates a fresh link code,
 * e-mails it, and audits AUTH_LINK_SENT. If sending fails, the job runner
 * retries and a new code is created; the failed one is revoked by the retry.
 */
export async function sendPasswordLink(payload: unknown, context: JobContext): Promise<void> {
  const { userId, purpose, requestedById } = sendPasswordLinkPayloadSchema.parse(payload);
  const { prisma, mailer, webBaseUrl } = context;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive || user.authProvider !== 'LOCAL') {
    logger.warn(
      `${JOB_TYPES.AUTH_SEND_PASSWORD_LINK}: user ${userId} cannot receive links, skipped`,
    );
    return;
  }
  if (purpose === 'INVITE' && user.passwordHash) {
    logger.warn(
      `${JOB_TYPES.AUTH_SEND_PASSWORD_LINK}: user ${userId} already has a password, invite skipped`,
    );
    return;
  }

  const requestedBy = requestedById
    ? await prisma.user.findUnique({ where: { id: requestedById }, select: { fullName: true } })
    : null;

  const { link, expiresAt } = await issuePasswordLink(prisma, {
    userId,
    purpose,
    createdById: requestedById,
    webBaseUrl,
  });

  const message =
    purpose === 'INVITE'
      ? inviteMessage({
          to: user.email,
          fullName: user.fullName,
          createdByName: requestedBy?.fullName ?? null,
          link,
          expiresAt,
        })
      : resetMessage({ to: user.email, fullName: user.fullName, link, expiresAt });

  const deliveredTo = await mailer.send(message);

  await prisma.auditLog.create({
    data: {
      actorUserId: requestedById,
      action: 'AUTH_LINK_SENT',
      entityType: 'User',
      entityId: String(userId),
      afterValue: { purpose, recipient: deliveredTo, expiresAt: expiresAt.toISOString() },
    },
  });
}
