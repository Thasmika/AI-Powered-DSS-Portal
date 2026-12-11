import { JOB_TYPES, notificationEmailPayloadSchema, renderTemplate } from '@dss/shared';
import { templateFor } from '@dss/server';
import { logger } from '../logger.js';
import { noticeMessage } from '../mail/templates.js';
import type { JobContext } from './context.js';

/**
 * notifications.email (Step 8): words one notice with its current template and sends it
 * through the mailer, so the redirect rule applies (A-17). A failure is retried by the runner;
 * the job's dedupe key means the same notice is never queued twice.
 */
export async function sendNotificationEmail(payload: unknown, context: JobContext): Promise<void> {
  const { userId, kind, values, link } = notificationEmailPayloadSchema.parse(payload);
  const { prisma, mailer, webBaseUrl } = context;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, isActive: true },
  });
  if (!user || !user.isActive) {
    logger.warn(`${JOB_TYPES.NOTIFICATION_EMAIL}: user ${userId} is not active, skipped`);
    return;
  }
  const template = await templateFor(prisma, kind);
  if (!template.sendEmail) {
    logger.info(`${JOB_TYPES.NOTIFICATION_EMAIL}: e-mail for ${kind} is switched off, skipped`);
    return;
  }
  const fullLink = link ? new URL(link, webBaseUrl).toString() : null;
  const filled = { ...values, link: fullLink ?? '' };
  await mailer.send(
    noticeMessage({
      to: user.email,
      subject: renderTemplate(template.subject, filled),
      text: renderTemplate(template.body, filled),
      link: fullLink,
    }),
  );
}
