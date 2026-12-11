import { describe, expect, it } from 'vitest';
import { readMailConfig } from './mail-config.js';
import { type MailMessage, type MailSender, Mailer } from './mailer.js';
import { formatColomboTime, inviteMessage, NO_REPLY_NOTE, noticeMessage } from './templates.js';

describe('noticeMessage', () => {
  it('turns the link line into a button and escapes the rest', () => {
    const link = 'http://localhost:5173/sops/4';
    const mail = noticeMessage({
      to: 'a@example.com',
      subject: 'WH01-SCA: Validation is with you',
      text: `Hello <Ann>,\n\nOpen the SOP: ${link}`,
      link,
    });
    expect(mail.text).toContain(link);
    expect(mail.html).toContain('&lt;Ann&gt;');
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.html).not.toContain('<p></p>');
  });

  it('has no button without a link', () => {
    const mail = noticeMessage({
      to: 'a@example.com',
      subject: 'S',
      text: 'One\n\nTwo',
      link: null,
    });
    expect(mail.html).not.toContain('href');
  });
});

class MemorySender implements MailSender {
  sent: (MailMessage & { from: string })[] = [];
  async send(message: MailMessage & { from: string }): Promise<void> {
    this.sent.push(message);
  }
}

const message: MailMessage = {
  to: 'person@example.com',
  subject: 'Hi',
  text: 'Body',
  html: '<p>Body</p>',
};

describe('Mailer redirect rule', () => {
  it('sends to the real recipient when no redirect is set', async () => {
    const sender = new MemorySender();
    const to = await new Mailer(sender, { from: 'DSS <a@b.c>', redirectTo: null }).send(message);
    expect(to).toBe('person@example.com');
    expect(sender.sent[0]?.subject).toBe('Hi');
  });

  it('redirects and names the intended recipient', async () => {
    const sender = new MemorySender();
    const to = await new Mailer(sender, {
      from: 'DSS <a@b.c>',
      redirectTo: 'dev@example.com',
    }).send(message);
    expect(to).toBe('dev@example.com');
    expect(sender.sent[0]?.text).toContain('Intended for: person@example.com');
    expect(sender.sent[0]?.subject).toBe('[Redirected] Hi');
  });
});

describe('readMailConfig safety rules', () => {
  const smtp = {
    MAIL_ENABLED: 'true',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '465',
    SMTP_SECURE: 'true',
    SMTP_USER: 'apikey',
    SMTP_PASS: 'x',
    MAIL_FROM_ADDRESS: 'noreply@example.com',
    MAIL_FROM_NAME: 'Example Portal',
  };
  const redirected = { ...smtp, MAIL_REDIRECT_TO: 'dev@example.com' };

  it('uses the log sender by default', () => {
    expect(readMailConfig({}).transport).toBe('log');
    expect(readMailConfig({ MAIL_ENABLED: 'false' }).transport).toBe('log');
  });

  it('refuses smtp without a redirect outside production', () => {
    expect(() => readMailConfig(smtp)).toThrow(/MAIL_REDIRECT_TO/);
  });

  it('reads the DSS Portal settings', () => {
    const config = readMailConfig(redirected);
    expect(config.from).toBe('"Example Portal" <noreply@example.com>');
    expect(config.smtp).toEqual({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      user: 'apikey',
      password: 'x',
    });
  });

  it('works out SMTP_SECURE from the port when it is not set', () => {
    expect(readMailConfig({ ...redirected, SMTP_SECURE: '' }).smtp?.secure).toBe(true);
    expect(readMailConfig({ ...redirected, SMTP_SECURE: '', SMTP_PORT: '587' }).smtp?.secure).toBe(
      false,
    );
  });

  it('names the missing settings', () => {
    expect(() => readMailConfig({ ...redirected, SMTP_PASS: '' })).toThrow(/SMTP_PASS/);
  });

  it('refuses flags that are not true or false', () => {
    expect(() => readMailConfig({ MAIL_ENABLED: 'yes' })).toThrow(/true or false/);
  });

  it('points out the old setting names', () => {
    expect(() => readMailConfig({ MAIL_TRANSPORT: 'smtp' })).toThrow(
      /MAIL_TRANSPORT is now MAIL_ENABLED/,
    );
    expect(() => readMailConfig({ SMTP_PASSWORD: 'x' })).toThrow(/SMTP_PASS/);
  });

  it('refuses the log sender in production', () => {
    expect(() => readMailConfig({ APP_ENV: 'production' })).toThrow(/must be true in production/);
  });

  it('refuses a redirect in production', () => {
    expect(() => readMailConfig({ ...redirected, APP_ENV: 'production' })).toThrow(
      /must be empty in production/,
    );
  });

  it('accepts production without a redirect', () => {
    expect(readMailConfig({ ...smtp, APP_ENV: 'production' }).redirectTo).toBeNull();
  });
});

describe('no-reply note', () => {
  it('is in every e-mail', () => {
    const notice = noticeMessage({ to: 'a@example.com', subject: 'S', text: 'Body', link: null });
    expect(notice.text).toContain(NO_REPLY_NOTE);
    expect(notice.html).toContain('not monitored');
  });
});

describe('templates', () => {
  it('shows times in Sri Lanka time', () => {
    expect(formatColomboTime(new Date('2026-11-12T00:00:00Z'))).toBe(
      '12 Nov 2026, 05:30 (Sri Lanka time)',
    );
  });

  it('escapes names in the HTML part', () => {
    const invite = inviteMessage({
      to: 'a@example.com',
      fullName: '<script>x</script>',
      createdByName: null,
      link: 'http://localhost:5173/set-password#token=abc',
      expiresAt: new Date(),
    });
    expect(invite.html).not.toContain('<script>');
    expect(invite.text).toContain('#token=abc');
  });
});
