import { z } from 'zod';
import { type CalendarOptions, workingMsBetween } from './sla-calendar.js';
import { isOpenStageStatus, slaIndicator, type TaskState } from './workflow/machine.js';

/**
 * Notices (BRS 5.8 with C-10, P-10, Step 8). Each kind has a template the administrator can
 * edit; the rule that sends it is fixed in code. Every notice has a dedupe key, so a rule
 * fires once per task and person however often the scan runs (A-14).
 */
export const NOTIFICATION_KINDS = [
  'STAGE_STARTED',
  'TASK_REASSIGNED',
  'REVIEW_REQUESTED',
  'DUE_SOON',
  'OVERDUE',
  'LONG_WAITING',
  'ESCALATION',
  'CLIENT_CONFIRMATION_UPLOADED',
  'VERSION_ACTIVE',
  'ADDENDUM_PENDING',
  'WEEKLY_REPORT_READY',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Values a template may use, written as {name}. */
export const TEMPLATE_PLACEHOLDERS = [
  'recipientName',
  'sopCode',
  'sopTitle',
  'stageName',
  'dueDate',
  'daysOverdue',
  'assigneeName',
  'versionCode',
  'actorName',
  'weekEnding',
  'link',
] as const;
export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];
export type TemplateValues = Partial<Record<TemplatePlaceholder, string>>;

export interface NotificationTemplateDefault {
  kind: NotificationKind;
  label: string;
  /** Who gets it and when, shown on the template screen. */
  rule: string;
  subject: string;
  body: string;
}

export const NOTIFICATION_TEMPLATE_DEFAULTS: Record<NotificationKind, NotificationTemplateDefault> =
  {
    STAGE_STARTED: {
      kind: 'STAGE_STARTED',
      label: 'Stage started',
      rule: 'The person a stage is assigned to, when it starts (the team lead when nobody is assigned)',
      subject: '{sopCode}: {stageName} is with you',
      body: 'Hello {recipientName},\n\nStage "{stageName}" of {sopCode} {sopTitle} has started and is assigned to you. It is due on {dueDate}.\n\nOpen the SOP: {link}',
    },
    TASK_REASSIGNED: {
      kind: 'TASK_REASSIGNED',
      label: 'Task reassigned',
      rule: 'The new assignee, when the DSS Manager reassigns a stage',
      subject: '{sopCode}: {stageName} was reassigned to you',
      body: 'Hello {recipientName},\n\n{actorName} reassigned stage "{stageName}" of {sopCode} {sopTitle} to you. It is due on {dueDate}.\n\nOpen the SOP: {link}',
    },
    REVIEW_REQUESTED: {
      kind: 'REVIEW_REQUESTED',
      label: 'Review requested',
      rule: 'A person nominated as a stage 3 reviewer',
      subject: '{sopCode}: please review the draft',
      body: 'Hello {recipientName},\n\n{actorName} asked you to review the draft of {sopCode} {sopTitle}. The review is due on {dueDate}.\n\nOpen the SOP: {link}',
    },
    DUE_SOON: {
      kind: 'DUE_SOON',
      label: 'Due soon',
      rule: 'The assignee, when a stage enters "Due soon" (setting sla.dueSoonDays)',
      subject: '{sopCode}: {stageName} is due on {dueDate}',
      body: 'Hello {recipientName},\n\nStage "{stageName}" of {sopCode} {sopTitle} is due on {dueDate}.\n\nOpen the SOP: {link}',
    },
    OVERDUE: {
      kind: 'OVERDUE',
      label: 'Overdue',
      rule: 'The assignee and the team lead, when a stage passes its due date',
      subject: '{sopCode}: {stageName} is overdue',
      body: 'Hello {recipientName},\n\nStage "{stageName}" of {sopCode} {sopTitle} was due on {dueDate} and is not finished. Assigned to: {assigneeName}.\n\nOpen the SOP: {link}',
    },
    LONG_WAITING: {
      kind: 'LONG_WAITING',
      label: 'Long waiting',
      rule: 'The team lead, when a stage is past its due date by the long-waiting days (setting sla.longWaitingDays)',
      subject: '{sopCode}: {stageName} is {daysOverdue} days overdue',
      body: 'Hello {recipientName},\n\nStage "{stageName}" of {sopCode} {sopTitle} is {daysOverdue} SLA days past its due date of {dueDate}. Assigned to: {assigneeName}.\n\nOpen the SOP: {link}',
    },
    ESCALATION: {
      kind: 'ESCALATION',
      label: 'Escalation',
      rule: 'The department head, when a stage is past its due date by the escalation days (setting sla.escalationDays)',
      subject: 'Escalation: {sopCode} {stageName} is {daysOverdue} days overdue',
      body: 'Hello {recipientName},\n\nStage "{stageName}" of {sopCode} {sopTitle} is {daysOverdue} SLA days past its due date of {dueDate}. Assigned to: {assigneeName}.\n\nOpen the SOP: {link}',
    },
    CLIENT_CONFIRMATION_UPLOADED: {
      kind: 'CLIENT_CONFIRMATION_UPLOADED',
      label: 'Client confirmation uploaded',
      rule: 'The SOP owner and the warehouse Site Head, when the MBD owner uploads the client confirmation at stage 4',
      subject: '{sopCode}: client confirmation uploaded',
      body: 'Hello {recipientName},\n\n{actorName} uploaded the client confirmation for {sopCode} {sopTitle}.\n\nOpen the SOP: {link}',
    },
    VERSION_ACTIVE: {
      kind: 'VERSION_ACTIVE',
      label: 'New version Active',
      rule: 'The SOP owner, the client MBD owner and the warehouse Site Head, when a version is published',
      subject: '{versionCode} is now Active',
      body: 'Hello {recipientName},\n\n{versionCode} of {sopCode} {sopTitle} is now the Active version.\n\nOpen the SOP: {link}',
    },
    ADDENDUM_PENDING: {
      kind: 'ADDENDUM_PENDING',
      label: 'Addendum pending',
      rule: 'The MBD owner, the SOP owner and the MBD team lead, when the addendum is still pending the set days after publishing, and again each time the same number of days passes (setting sla.addendumPendingDays)',
      subject: '{versionCode}: the addendum is still pending',
      body: 'Hello {recipientName},\n\n{versionCode} of {sopCode} {sopTitle} is Active, but the client agreement addendum is still pending.\n\nOpen the SOP: {link}',
    },
    WEEKLY_REPORT_READY: {
      kind: 'WEEKLY_REPORT_READY',
      label: 'Weekly management report ready',
      rule: 'Everyone with the DSS Manager role and the people added to the weekly report list, when the worker makes the weekly PDF (settings reports.weeklyDay and reports.weeklyHour)',
      subject: 'Weekly management report for the week ending {weekEnding}',
      body: 'Hello {recipientName},\n\nThe weekly management report for the week ending {weekEnding} is ready. Open it to view or download the PDF.\n\nOpen the report: {link}',
    },
  };

/** A due date as people read it: "18 Nov 2026, 10:00" in Sri Lanka time (C-14). */
export function noticeDate(value: Date | string | null): string {
  if (!value) return 'no due date';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

export function isNotificationKind(value: string): value is NotificationKind {
  return (NOTIFICATION_KINDS as readonly string[]).includes(value);
}

const PLACEHOLDER = /\{([A-Za-z]+)\}/g;

/** Fills {name} with its value. A known name without a value becomes empty. */
export function renderTemplate(text: string, values: TemplateValues): string {
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    (TEMPLATE_PLACEHOLDERS as readonly string[]).includes(name)
      ? (values[name as TemplatePlaceholder] ?? '')
      : whole,
  );
}

/** The unknown {names} in a template, so a typing mistake is caught when it is saved. */
export function unknownPlaceholders(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER)) {
    if (!(TEMPLATE_PLACEHOLDERS as readonly string[]).includes(match[1])) found.add(match[1]);
  }
  return [...found];
}

const templateText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter the ${label}`)
    .max(max, `Keep the ${label} under ${max} characters`)
    .refine((text) => unknownPlaceholders(text).length === 0, {
      error: (issue) =>
        `Unknown placeholder: ${unknownPlaceholders(String(issue.input))
          .map((n) => `{${n}}`)
          .join(', ')}`,
    });

export const updateNotificationTemplateRequestSchema = z.strictObject({
  subject: templateText(255, 'subject'),
  body: templateText(5000, 'message'),
  sendInApp: z.boolean(),
  sendEmail: z.boolean(),
});
export type UpdateNotificationTemplateRequest = z.infer<
  typeof updateNotificationTemplateRequestSchema
>;

export interface NotificationTemplateView extends NotificationTemplateDefault {
  sendInApp: boolean;
  sendEmail: boolean;
  /** True when the wording differs from the default. */
  changed: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface NotificationView {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationListView {
  unread: number;
  items: NotificationView[];
}

/**
 * Payload of notifications.email: one notice to one person. The worker words it with the
 * template at send time and turns the link into a full address with WEB_BASE_URL.
 */
export const notificationEmailPayloadSchema = z.strictObject({
  userId: z.number().int().positive(),
  kind: z.enum(NOTIFICATION_KINDS),
  values: z.partialRecord(z.enum(TEMPLATE_PLACEHOLDERS), z.string()),
  /** Path inside the web app, such as /sops/12. */
  link: z.string().max(255).nullable(),
});
export type NotificationEmailPayload = z.infer<typeof notificationEmailPayloadSchema>;

// ---------------------------------------------------------------------------
// The SLA scan (C-10): which time-based notices a stage task is due now.
// ---------------------------------------------------------------------------

export interface SlaThresholds {
  dueSoonDays: number;
  longWaitingDays: number;
  escalationDays: number;
}

export type SlaNoticeKind = Extract<
  NotificationKind,
  'DUE_SOON' | 'OVERDUE' | 'LONG_WAITING' | 'ESCALATION'
>;

const DAY_MS = 86_400_000;

/**
 * SLA days a task is past its due date: 0 when it is not overdue. A stopped clock
 * (hold, or awaiting input when it does not count) uses the time that was left.
 */
export function slaDaysOverdue(
  task: Pick<TaskState, 'status' | 'dueAt' | 'pausedRemainingSeconds'>,
  now: Date,
  calendar: CalendarOptions,
): number {
  if (!isOpenStageStatus(task.status) || !task.dueAt) return 0;
  if (task.pausedRemainingSeconds !== null) {
    return task.pausedRemainingSeconds < 0 ? -task.pausedRemainingSeconds / 86_400 : 0;
  }
  const due = new Date(task.dueAt);
  return now > due ? workingMsBetween(due, now, calendar) / DAY_MS : 0;
}

/**
 * The time-based notices that apply to an open task now. A task on hold gets none: its
 * clock is stopped on purpose. The scan sends each one once (dedupe key), so returning a
 * notice that was already sent is harmless.
 */
export function slaNoticesFor(
  task: Pick<TaskState, 'status' | 'dueAt' | 'pausedRemainingSeconds'>,
  now: Date,
  thresholds: SlaThresholds,
  calendar: CalendarOptions,
): SlaNoticeKind[] {
  if (task.status === 'ON_HOLD') return [];
  const indicator = slaIndicator(task, now, thresholds.dueSoonDays, calendar);
  if (indicator === null || indicator === 'ON_TRACK') return [];
  if (indicator === 'DUE_SOON') return ['DUE_SOON'];
  const notices: SlaNoticeKind[] = ['OVERDUE'];
  const days = slaDaysOverdue(task, now, calendar);
  if (days >= thresholds.longWaitingDays) notices.push('LONG_WAITING');
  if (days >= thresholds.escalationDays) notices.push('ESCALATION');
  return notices;
}

export interface NoticePeople {
  assigneeUserId: number | null;
  teamLeadUserId: number | null;
  departmentHeadUserId: number | null;
}

/**
 * Who gets a time-based notice (P-10). A person who qualifies twice, such as the DSS Manager
 * as team lead and assignee, is listed once and so gets one message.
 */
export function slaNoticeRecipients(kind: SlaNoticeKind, people: NoticePeople): number[] {
  const { assigneeUserId, teamLeadUserId, departmentHeadUserId } = people;
  const ids =
    kind === 'DUE_SOON'
      ? [assigneeUserId ?? teamLeadUserId]
      : kind === 'OVERDUE'
        ? [assigneeUserId, teamLeadUserId]
        : kind === 'LONG_WAITING'
          ? [teamLeadUserId]
          : [departmentHeadUserId];
  return uniqueIds(ids);
}

export function uniqueIds(ids: readonly (number | null | undefined)[]): number[] {
  return [...new Set(ids.filter((id): id is number => typeof id === 'number'))];
}

/** Dedupe key of a task notice: one per task start, kind and person (A-14). */
export function taskNoticeKey(
  task: { id: number; startedAt: Date | string | null },
  kind: NotificationKind,
  userId: number,
): string {
  const started = task.startedAt ? new Date(task.startedAt).getTime() : 0;
  return `task:${task.id}:${started}:${kind}:${userId}`;
}
