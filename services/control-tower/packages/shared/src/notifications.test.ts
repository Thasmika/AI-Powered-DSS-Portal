import { describe, expect, it } from 'vitest';
import { recurringSlot } from './jobs.js';
import {
  NOTIFICATION_KINDS,
  NOTIFICATION_TEMPLATE_DEFAULTS,
  renderTemplate,
  slaDaysOverdue,
  slaNoticeRecipients,
  slaNoticesFor,
  taskNoticeKey,
  unknownPlaceholders,
  updateNotificationTemplateRequestSchema,
} from './notifications.js';
import { compareTasks, type TaskView } from './tasks.js';

const calendar = { holidays: new Set<string>() };
const thresholds = { dueSoonDays: 2, longWaitingDays: 3, escalationDays: 5 };
// Monday 16 November 2026, 10:00 in Colombo.
const due = new Date('2026-11-16T04:30:00Z');
const task = (status: 'IN_PROGRESS' | 'ON_HOLD' | 'COMPLETED' = 'IN_PROGRESS') => ({
  status,
  dueAt: due.toISOString(),
  pausedRemainingSeconds: null,
});
const at = (iso: string) => new Date(iso);

describe('templates', () => {
  it('every kind has a default whose placeholders are known', () => {
    for (const kind of NOTIFICATION_KINDS) {
      const t = NOTIFICATION_TEMPLATE_DEFAULTS[kind];
      expect(t.kind).toBe(kind);
      expect(unknownPlaceholders(t.subject + t.body)).toEqual([]);
      expect(t.body).not.toContain('\u2014');
    }
  });

  it('fills known placeholders and leaves unknown ones alone', () => {
    expect(renderTemplate('{sopCode} {stageName} {nope} {dueDate}', { sopCode: 'WH01-SCA' })).toBe(
      'WH01-SCA  {nope} ',
    );
  });

  it('refuses a template with a typing mistake', () => {
    const result = updateNotificationTemplateRequestSchema.safeParse({
      subject: '{sopCod} is due',
      body: 'Hello',
      sendInApp: true,
      sendEmail: false,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('Unknown placeholder: {sopCod}');
  });
});

describe('slaNoticesFor', () => {
  it('sends nothing while on track', () => {
    expect(slaNoticesFor(task(), at('2026-11-10T04:30:00Z'), thresholds, calendar)).toEqual([]);
  });

  it('sends due soon within 2 SLA days of the due date', () => {
    expect(slaNoticesFor(task(), at('2026-11-13T04:30:00Z'), thresholds, calendar)).toEqual([
      'DUE_SOON',
    ]);
  });

  it('adds long waiting at 3 and escalation at 5 SLA days past the due date', () => {
    expect(slaNoticesFor(task(), at('2026-11-17T04:30:00Z'), thresholds, calendar)).toEqual([
      'OVERDUE',
    ]);
    expect(slaNoticesFor(task(), at('2026-11-19T04:30:00Z'), thresholds, calendar)).toEqual([
      'OVERDUE',
      'LONG_WAITING',
    ]);
    // Five working days: Tuesday to Friday, then Monday.
    expect(slaNoticesFor(task(), at('2026-11-23T04:30:00Z'), thresholds, calendar)).toEqual([
      'OVERDUE',
      'LONG_WAITING',
      'ESCALATION',
    ]);
  });

  it('skips weekends when counting days overdue', () => {
    // Monday 10:00 to midnight, then Tuesday to Friday; Saturday does not count.
    expect(slaDaysOverdue(task(), at('2026-11-21T04:30:00Z'), calendar)).toBeCloseTo(4 + 14 / 24);
  });

  it('sends nothing for a task on hold or closed', () => {
    const late = at('2026-11-30T04:30:00Z');
    expect(slaNoticesFor(task('ON_HOLD'), late, thresholds, calendar)).toEqual([]);
    expect(slaNoticesFor(task('COMPLETED'), late, thresholds, calendar)).toEqual([]);
  });

  it('uses the time left when the clock is stopped', () => {
    const paused = {
      status: 'AWAITING_INPUT' as const,
      dueAt: due.toISOString(),
      pausedRemainingSeconds: -4 * 86_400,
    };
    expect(slaNoticesFor(paused, due, thresholds, calendar)).toEqual(['OVERDUE', 'LONG_WAITING']);
  });
});

describe('slaNoticeRecipients (P-10)', () => {
  const people = { assigneeUserId: 7, teamLeadUserId: 1, departmentHeadUserId: 1 };

  it('routes each notice', () => {
    expect(slaNoticeRecipients('DUE_SOON', people)).toEqual([7]);
    expect(slaNoticeRecipients('OVERDUE', people)).toEqual([7, 1]);
    expect(slaNoticeRecipients('LONG_WAITING', people)).toEqual([1]);
    expect(slaNoticeRecipients('ESCALATION', people)).toEqual([1]);
  });

  it('sends one message to a person who qualifies twice', () => {
    expect(slaNoticeRecipients('OVERDUE', { ...people, assigneeUserId: 1 })).toEqual([1]);
  });

  it('falls back to the team lead when nobody is assigned', () => {
    expect(slaNoticeRecipients('DUE_SOON', { ...people, assigneeUserId: null })).toEqual([1]);
  });
});

describe('keys and slots', () => {
  it('keys a notice by task start, kind and person', () => {
    const key = taskNoticeKey({ id: 5, startedAt: due }, 'OVERDUE', 3);
    expect(key).toBe(`task:5:${due.getTime()}:OVERDUE:3`);
  });

  it('puts every moment of a 15-minute slot into one job', () => {
    const a = recurringSlot('notifications.sla-scan', 15, at('2026-11-17T09:00:01Z'));
    const b = recurringSlot('notifications.sla-scan', 15, at('2026-11-17T09:14:59Z'));
    const c = recurringSlot('notifications.sla-scan', 15, at('2026-11-17T09:15:00Z'));
    expect(a.dedupeKey).toBe(b.dedupeKey);
    expect(c.dedupeKey).not.toBe(a.dedupeKey);
    expect(a.runAt.toISOString()).toBe('2026-11-17T09:00:00.000Z');
  });
});

describe('compareTasks', () => {
  const view = (id: number, sla: TaskView['sla'], daysOverdue: number, dueAt: string | null) =>
    ({ stageTaskId: id, sla, daysOverdue, dueAt }) as TaskView;

  it('puts overdue first, most overdue on top, then by due date', () => {
    const tasks = [
      view(1, 'ON_TRACK', 0, '2026-12-01'),
      view(2, 'OVER_SLA', 1, '2026-11-10'),
      view(3, null, 0, null),
      view(4, 'OVER_SLA', 4, '2026-11-05'),
      view(5, 'DUE_SOON', 0, '2026-11-18'),
    ];
    expect(tasks.sort(compareTasks).map((t) => t.stageTaskId)).toEqual([4, 2, 5, 1, 3]);
  });
});
