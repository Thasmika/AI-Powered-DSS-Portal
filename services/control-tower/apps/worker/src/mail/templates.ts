import { escapeHtml, type MailMessage } from './mailer.js';

/**
 * E-mail wording. Invite and reset (Step 2 guide section 11.2) stay fixed in code because
 * they carry sign-in links; notices use the templates the administrator edits (Step 8).
 */

/** The sender is send-only (IT, 8 December 2026). */
export const NO_REPLY_NOTE =
  'This is an automatic message from the DSS Operations Control Tower. Replies to this address are not monitored.';

/** Times in e-mails are shown in Sri Lanka time (times are stored in UTC). */
export function formatColomboTime(date: Date): string {
  return `${new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)} (Sri Lanka time)`;
}

export function inviteMessage(input: {
  to: string;
  fullName: string;
  createdByName: string | null;
  link: string;
  expiresAt: Date;
}): MailMessage {
  const creator = input.createdByName ?? 'The DSS team';
  const expiry = formatColomboTime(input.expiresAt);
  const lines = [
    `Hello ${input.fullName},`,
    '',
    `${creator} has created an account for you in the DSS Operations Control Tower.`,
    'Open this link to choose your password:',
    '',
    input.link,
    '',
    `The link works once and expires on ${expiry}.`,
    'If you did not expect this e-mail, ignore it and tell the DSS team.',
  ];
  return {
    to: input.to,
    subject: 'DSS Control Tower: set up your account',
    text: withNote(lines.join('\n')),
    html: html(lines, input.link, 'Set up my account'),
  };
}

export function resetMessage(input: {
  to: string;
  fullName: string;
  link: string;
  expiresAt: Date;
}): MailMessage {
  const expiry = formatColomboTime(input.expiresAt);
  const lines = [
    `Hello ${input.fullName},`,
    '',
    'Someone asked to reset the password of your DSS Operations Control Tower account.',
    'Open this link to choose a new password:',
    '',
    input.link,
    '',
    `The link works once and expires on ${expiry}.`,
    'If you did not ask for this, ignore this e-mail. Your password stays the same.',
  ];
  return {
    to: input.to,
    subject: 'DSS Control Tower: reset your password',
    text: withNote(lines.join('\n')),
    html: html(lines, input.link, 'Choose a new password'),
  };
}

/** A notice worded by its template. The full link, when there is one, becomes a button. */
export function noticeMessage(input: {
  to: string;
  subject: string;
  text: string;
  link: string | null;
}): MailMessage {
  const lines = input.text.split('\n');
  return {
    to: input.to,
    subject: input.subject,
    text: withNote(input.text),
    html: input.link
      ? html(
          lines.map((line) => (line.endsWith(input.link!) ? input.link! : line)),
          input.link,
          'Open in the Control Tower',
        )
      : html(lines, '', ''),
  };
}

/** The link line becomes a button; every other line is escaped text. */
function html(lines: string[], link: string, buttonLabel: string): string {
  const body = lines
    .map((line) =>
      link && line === link
        ? `<p><a href="${escapeHtml(link)}" style="background:#b84f00;color:#fff;padding:10px 16px;text-decoration:none;border-radius:4px">${escapeHtml(buttonLabel)}</a></p>` +
          `<p style="font-size:12px;color:#555">Or copy this address: ${escapeHtml(link)}</p>`
        : line === ''
          ? ''
          : `<p>${escapeHtml(line)}</p>`,
    )
    .join('\n');
  const note = `<p style="font-size:12px;color:#555;border-top:1px solid #d5dae0;padding-top:8px">${escapeHtml(NO_REPLY_NOTE)}</p>`;
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#18222d">${body}\n${note}</div>`;
}

function withNote(text: string): string {
  return `${text}\n\n--\n${NO_REPLY_NOTE}`;
}
