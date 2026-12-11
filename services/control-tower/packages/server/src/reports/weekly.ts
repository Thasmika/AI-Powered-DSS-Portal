import type { Prisma, PrismaClient } from '@dss/db';
import { buildWeeklySummary, ROLE_KEYS, type WeeklySummary } from '@dss/shared';
import {
  dashboardContext,
  loadDashSops,
  loadDashVersions,
  loadDoneStages,
  stageNames,
} from '../dashboard.js';
import type { LocalFileStore } from '../file-store.js';
import { notify, type NotifyDb } from '../notifications.js';
import { renderWeeklyPdf } from './weekly-pdf.js';

export const WEEKLY_FOLDER = 'Reports/Weekly';
export const DEPARTMENT_SCOPE_LABEL = 'All warehouses and clients';
export const WEEKLY_REPORT_LINK = '/reports/weekly';

/** The weekly figures for the SOPs matching the filter, over the seven days up to now. */
export async function weeklySummaryFor(
  db: PrismaClient,
  sopWhere: Prisma.SopWhereInput,
  warehouses: readonly { id: number; code: string }[],
  scopeLabel: string,
  now = new Date(),
): Promise<WeeklySummary> {
  const range = { from: new Date(now.getTime() - 7 * 86_400_000), to: now };
  const ctx = await dashboardContext(db, now);
  const names = await stageNames(db);
  const [sops, done, versions] = await Promise.all([
    loadDashSops(db, sopWhere, ctx),
    loadDoneStages(db, sopWhere, range, names),
    loadDashVersions(db, sopWhere, range),
  ]);
  return buildWeeklySummary({ sops, done, versions, warehouses, scopeLabel, now });
}

/**
 * Who receives the weekly PDF (B-08): every active person with the DSS Manager role, and the
 * active people on the weekly report list.
 */
export async function weeklyRecipientIds(db: NotifyDb): Promise<number[]> {
  const people = await db.user.findMany({
    where: {
      isActive: true,
      OR: [
        { roles: { some: { role: { key: ROLE_KEYS.DSS_MANAGER } } } },
        { weeklyRecipient: { isNot: null } },
      ],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return people.map((p) => p.id);
}

/** "16 Nov 2026" for a YYYY-MM-DD day. */
function dayText(day: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${day}T00:00:00.000Z`));
}

/**
 * reports.weekly: the department-wide weekly PDF for the week ending on that day, kept in the
 * file store, and a notice with an e-mail to each recipient (B-08). Running it again for the
 * same week changes nothing.
 */
export async function generateWeeklyReport(
  db: PrismaClient,
  store: LocalFileStore,
  weekEnding: string,
  now = new Date(),
): Promise<{ id: number; created: boolean }> {
  const day = new Date(`${weekEnding}T00:00:00.000Z`);
  const existing = await db.weeklyReport.findUnique({ where: { weekEnding: day } });
  if (existing) return { id: existing.id, created: false };

  const warehouses = await db.warehouse.findMany({
    where: { isActive: true },
    select: { id: true, code: true },
    orderBy: { code: 'asc' },
  });
  const summary = await weeklySummaryFor(db, {}, warehouses, DEPARTMENT_SCOPE_LABEL, now);
  const pdf = await renderWeeklyPdf(summary, now);
  const key = await store.save(`${WEEKLY_FOLDER}/Weekly management report ${weekEnding}.pdf`, pdf);
  try {
    const row = await db.$transaction(async (tx) => {
      const created = await tx.weeklyReport.create({
        data: { weekEnding: day, storageKey: key, sizeBytes: pdf.length },
      });
      await notify(tx, {
        kind: 'WEEKLY_REPORT_READY',
        recipients: await weeklyRecipientIds(tx),
        keyFor: (userId) => `weekly:${created.id}:${userId}`,
        values: { weekEnding: dayText(weekEnding) },
        link: WEEKLY_REPORT_LINK,
      });
      return created;
    });
    return { id: row.id, created: true };
  } catch (error) {
    // Another worker finished the same week first; keep theirs.
    await store.discardUnsaved(key);
    const winner = await db.weeklyReport.findUnique({ where: { weekEnding: day } });
    if (!winner) throw error;
    return { id: winner.id, created: false };
  }
}
