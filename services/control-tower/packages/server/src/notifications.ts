import type { Prisma, PrismaClient } from '@dss/db';
import {
  effectiveSettingValue,
  JOB_TYPES,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  type NotificationEmailPayload,
  type NotificationKind,
  noticeDate,
  renderTemplate,
  SETTING_KEYS,
  type SettingKey,
  slaDaysBetween,
  slaDaysOverdue,
  slaNoticeRecipients,
  slaNoticesFor,
  type StageStatus,
  taskNoticeKey,
  type TemplateValues,
  uniqueIds,
  type WorkflowSnapshot,
} from '@dss/shared';
import { insertNew } from './insert-new.js';

export type NotifyDb = PrismaClient | Prisma.TransactionClient;

export interface NoticeInput {
  kind: NotificationKind;
  recipients: readonly (number | null | undefined)[];
  /** The dedupe key for one person (A-14). */
  keyFor: (userId: number) => string;
  values: TemplateValues;
  /** Path inside the web app. */
  link: string | null;
}

export interface NoticeResult {
  inApp: number;
  emails: number;
}

/** The template of a kind: the stored row, or the default wording with both channels on. */
export async function templateFor(db: NotifyDb, kind: NotificationKind) {
  const row = await db.notificationTemplate.findUnique({ where: { key: kind } });
  const fallback = NOTIFICATION_TEMPLATE_DEFAULTS[kind];
  return {
    subject: row?.subject ?? fallback.subject,
    body: row?.body ?? fallback.body,
    sendInApp: row?.sendInApp ?? true,
    sendEmail: row?.sendEmail ?? true,
  };
}

/**
 * Sends one notice to each recipient: an in-app row and an e-mail job, as the template says.
 * Both carry the dedupe key, so calling this again for the same event adds nothing. Disabled
 * people get nothing. Pass a transaction to make the notice part of the change behind it.
 */
export async function notify(db: NotifyDb, input: NoticeInput): Promise<NoticeResult> {
  const ids = uniqueIds(input.recipients);
  if (ids.length === 0) return { inApp: 0, emails: 0 };
  const [template, users] = await Promise.all([
    templateFor(db, input.kind),
    db.user.findMany({
      where: { id: { in: ids }, isActive: true },
      select: { id: true, fullName: true },
    }),
  ]);
  let inApp = 0;
  let emails = 0;
  for (const user of users) {
    const key = input.keyFor(user.id);
    const values: TemplateValues = {
      ...input.values,
      recipientName: user.fullName,
      link: input.link ?? '',
    };
    if (template.sendInApp) {
      inApp += await insertNew(db.notification, [
        {
          userId: user.id,
          kind: input.kind,
          title: renderTemplate(template.subject, values).slice(0, 255),
          body: renderTemplate(template.body, values),
          link: input.link,
          dedupeKey: key,
        },
      ]);
    }
    if (template.sendEmail) {
      const payload: NotificationEmailPayload = {
        userId: user.id,
        kind: input.kind,
        values: { ...input.values, recipientName: user.fullName },
        link: input.link,
      };
      emails += await insertNew(db.job, [
        {
          type: JOB_TYPES.NOTIFICATION_EMAIL,
          payload: payload as unknown as Prisma.InputJsonValue,
          dedupeKey: `${key}:email`,
        },
      ]);
    }
  }
  return { inApp, emails };
}

/**
 * The team lead of each stage team and the department head (A-18, P-10, B-03). The SOP
 * process belongs to DSS, so the department head is the lead of the DSS team.
 */
export async function noticeRouting(db: NotifyDb): Promise<{
  leads: Record<string, number | null>;
  departmentHeadUserId: number | null;
}> {
  const teams = await db.team.findMany({ select: { key: true, leadUserId: true } });
  const leads = Object.fromEntries(teams.map((t) => [t.key, t.leadUserId]));
  return { leads, departmentHeadUserId: leads.DSS ?? null };
}

async function numberSetting(db: NotifyDb, key: SettingKey): Promise<number> {
  const row = await db.setting.findUnique({ where: { key } });
  return effectiveSettingValue(key, row?.value);
}

export function sopLink(sopId: number): string {
  return `/sops/${sopId}`;
}

export interface SlaScanResult {
  tasks: number;
  versions: number;
  inApp: number;
  emails: number;
}

const OPEN_CLOCK: StageStatus[] = ['IN_PROGRESS', 'AWAITING_INPUT'];

/**
 * notifications.sla-scan (C-10, P-10): due soon, overdue, long waiting and escalation for every
 * open stage, and the addendum reminder for Active versions. Safe to run at any time and as
 * often as wanted: every notice has a dedupe key, so a second run sends nothing new.
 */
export async function runSlaScan(db: PrismaClient, now = new Date()): Promise<SlaScanResult> {
  const [dueSoonDays, longWaitingDays, escalationDays, addendumDays, holidays, routing] =
    await Promise.all([
      numberSetting(db, SETTING_KEYS.SLA_DUE_SOON_DAYS),
      numberSetting(db, SETTING_KEYS.SLA_LONG_WAITING_DAYS),
      numberSetting(db, SETTING_KEYS.SLA_ESCALATION_DAYS),
      numberSetting(db, SETTING_KEYS.SLA_ADDENDUM_PENDING_DAYS),
      db.holiday.findMany({ select: { date: true } }),
      noticeRouting(db),
    ]);
  const calendar = { holidays: new Set(holidays.map((h) => h.date.toISOString().slice(0, 10))) };
  const thresholds = { dueSoonDays, longWaitingDays, escalationDays };
  const result: SlaScanResult = { tasks: 0, versions: 0, inApp: 0, emails: 0 };
  const add = (r: NoticeResult) => {
    result.inApp += r.inApp;
    result.emails += r.emails;
  };

  const tasks = await db.stageTask.findMany({
    where: { status: { in: OPEN_CLOCK }, workflow: { status: 'IN_PROGRESS' } },
    include: {
      assignee: { select: { fullName: true } },
      workflow: {
        select: { snapshot: true, sop: { select: { id: true, code: true, title: true } } },
      },
    },
  });
  for (const task of tasks) {
    result.tasks++;
    const kinds = slaNoticesFor(
      {
        status: task.status,
        dueAt: task.dueAt?.toISOString() ?? null,
        pausedRemainingSeconds: task.pausedRemainingSeconds,
      },
      now,
      thresholds,
      calendar,
    );
    if (kinds.length === 0) continue;
    const snapshot = task.workflow.snapshot as unknown as WorkflowSnapshot;
    const stage = snapshot.stages.find((s) => s.stageNo === task.stageNo);
    const sop = task.workflow.sop;
    const days = slaDaysOverdue(
      {
        status: task.status,
        dueAt: task.dueAt?.toISOString() ?? null,
        pausedRemainingSeconds: task.pausedRemainingSeconds,
      },
      now,
      calendar,
    );
    const values: TemplateValues = {
      sopCode: sop.code,
      sopTitle: sop.title,
      stageName: stage?.name ?? `Stage ${task.stageNo}`,
      dueDate: noticeDate(task.dueAt),
      daysOverdue: String(Math.floor(days)),
      assigneeName: task.assignee?.fullName ?? 'nobody',
    };
    for (const kind of kinds) {
      add(
        await notify(db, {
          kind,
          recipients: slaNoticeRecipients(kind, {
            assigneeUserId: task.assigneeUserId,
            teamLeadUserId: routing.leads[task.teamKey] ?? null,
            departmentHeadUserId: routing.departmentHeadUserId,
          }),
          keyFor: (userId) => taskNoticeKey(task, kind, userId),
          values,
          link: sopLink(sop.id),
        }),
      );
    }
  }

  const pending = await db.sopVersion.findMany({
    where: { addendumPending: true, documentStatus: 'ACTIVE', effectiveAt: { not: null } },
    select: {
      id: true,
      code: true,
      effectiveAt: true,
      sop: {
        select: {
          id: true,
          code: true,
          title: true,
          ownerUserId: true,
          client: { select: { mbdOwnerUserId: true } },
        },
      },
    },
  });
  for (const version of pending) {
    result.versions++;
    const round = addendumReminderRound(
      slaDaysBetween(version.effectiveAt!, now, calendar),
      addendumDays,
    );
    if (round === 0) continue;
    add(
      await notify(db, {
        kind: 'ADDENDUM_PENDING',
        recipients: [
          version.sop.client?.mbdOwnerUserId,
          version.sop.ownerUserId,
          routing.leads.MBD,
        ],
        keyFor: (userId) => addendumReminderKey(version.id, round, userId),
        values: {
          sopCode: version.sop.code,
          sopTitle: version.sop.title,
          versionCode: version.code,
        },
        link: sopLink(version.sop.id),
      }),
    );
  }
  return result;
}

/**
 * Which addendum reminder is due (B-26): the first after the set SLA days, then one more
 * every time the same number of SLA days passes again. 0 while none is due yet.
 */
export function addendumReminderRound(slaDaysSincePublished: number, everyDays: number): number {
  return Math.max(0, Math.floor(slaDaysSincePublished / everyDays));
}

/** The first reminder keeps the key it had before reminders repeated, so it is not sent twice. */
export function addendumReminderKey(versionId: number, round: number, userId: number): string {
  const base = `version:${versionId}:ADDENDUM_PENDING`;
  return round === 1 ? `${base}:${userId}` : `${base}:${round}:${userId}`;
}
