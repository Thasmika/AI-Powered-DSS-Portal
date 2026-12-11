import nodemailer from 'nodemailer';
import { logger } from '../logger.js';
import type { MailConfig } from './mail-config.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** One way of delivering a message. Business code never sees which one is used (C-18, T-27). */
export interface MailSender {
  send(message: MailMessage & { from: string }): Promise<void>;
}

/** Everyday development: writes the whole message to the worker log and sends nothing. */
export class LogSender implements MailSender {
  async send(message: MailMessage & { from: string }): Promise<void> {
    logger.info(
      [
        'E-mail (log sender, not sent)',
        `  From:    ${message.from}`,
        `  To:      ${message.to}`,
        `  Subject: ${message.subject}`,
        ...message.text.split('\n').map((line) => `  | ${line}`),
      ].join('\n'),
    );
  }
}

/** Real sending through an SMTP server (the company's ZeptoMail service for the DSS Portal). */
export class SmtpSender implements MailSender {
  private readonly transporter;

  constructor(smtp: NonNullable<MailConfig['smtp']>) {
    this.transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      // Without TLS from the start, the STARTTLS upgrade is required: never plain text.
      secure: smtp.secure,
      requireTLS: !smtp.secure,
      auth: { user: smtp.user, pass: smtp.password },
      connectionTimeout: 15_000,
    });
  }

  async send(message: MailMessage & { from: string }): Promise<void> {
    await this.transporter.sendMail(message);
  }
}

/**
 * The mail component used by job handlers. Applies the redirect rule (A-17):
 * with MAIL_REDIRECT_TO set, the message goes there and says who it was meant for.
 */
export class Mailer {
  constructor(
    private readonly sender: MailSender,
    private readonly config: Pick<MailConfig, 'from' | 'redirectTo'>,
  ) {}

  /** Returns the address the message was actually delivered to, for the audit log. */
  async send(message: MailMessage): Promise<string> {
    const redirect = this.config.redirectTo;
    const finalMessage = redirect ? redirected(message, redirect) : message;
    await this.sender.send({ ...finalMessage, from: this.config.from });
    return finalMessage.to;
  }
}

function redirected(message: MailMessage, redirectTo: string): MailMessage {
  const note = `Intended for: ${message.to}`;
  return {
    to: redirectTo,
    subject: `[Redirected] ${message.subject}`,
    text: `${note}\n\n${message.text}`,
    html: `<p style="background:#fff3cd;padding:8px">${escapeHtml(note)}</p>${message.html}`,
  };
}

export function createMailer(config: MailConfig): Mailer {
  const sender = config.smtp ? new SmtpSender(config.smtp) : new LogSender();
  return new Mailer(sender, config);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
