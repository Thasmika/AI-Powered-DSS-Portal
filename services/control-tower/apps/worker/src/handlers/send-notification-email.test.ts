import { describe, expect, it, vi } from 'vitest';
import type { MailMessage } from '../mail/mailer.js';
import type { JobContext } from './context.js';
import { sendNotificationEmail } from './send-notification-email.js';

const payload = {
  userId: 4,
  kind: 'OVERDUE',
  values: { recipientName: 'Ann', sopCode: 'WH01-SCA', stageName: 'Validation' },
  link: '/sops/12',
};

function contextFor(options: {
  active?: boolean;
  template?: { subject: string; body: string; sendInApp: boolean; sendEmail: boolean } | null;
}) {
  const sent: MailMessage[] = [];
  const context = {
    prisma: {
      user: {
        findUnique: vi.fn(() =>
          Promise.resolve({ email: 'ann@example.com', isActive: options.active ?? true }),
        ),
      },
      notificationTemplate: { findUnique: vi.fn(() => Promise.resolve(options.template ?? null)) },
    },
    mailer: { send: vi.fn((m: MailMessage) => (sent.push(m), Promise.resolve(m.to))) },
    webBaseUrl: 'http://localhost:5173',
  } as unknown as JobContext;
  return { context, sent };
}

describe('sendNotificationEmail', () => {
  it('words the notice with the default template and a full link', async () => {
    const { context, sent } = contextFor({});
    await sendNotificationEmail(payload, context);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('ann@example.com');
    expect(sent[0].subject).toBe('WH01-SCA: Validation is overdue');
    expect(sent[0].text).toContain('Hello Ann,');
    expect(sent[0].text).toContain('http://localhost:5173/sops/12');
  });

  it('uses the edited template, and sends nothing when e-mail is switched off', async () => {
    const edited = { subject: 'Late: {sopCode}', body: 'See {link}', sendInApp: true };
    const on = contextFor({ template: { ...edited, sendEmail: true } });
    await sendNotificationEmail(payload, on.context);
    expect(on.sent[0]?.subject).toBe('Late: WH01-SCA');
    expect(on.sent[0]?.text.startsWith('See http://localhost:5173/sops/12\n')).toBe(true);
    const off = contextFor({ template: { ...edited, sendEmail: false } });
    await sendNotificationEmail(payload, off.context);
    expect(off.sent).toEqual([]);
  });

  it('skips a disabled person', async () => {
    const { context, sent } = contextFor({ active: false });
    await sendNotificationEmail(payload, context);
    expect(sent).toEqual([]);
  });
});
