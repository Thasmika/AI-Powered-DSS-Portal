import type { Prisma, PrismaClient } from '@dss/db';
import { checkImportRows, dateKeyOf, type ImportContext } from '@dss/shared';
import type { LocalFileStore } from '../file-store.js';
import { ImportReadError, readImportWorkbook, writeErrorReport } from './workbook.js';

/** Staging area of the import inside FILE_STORE_ROOT, outside the SOP Library. */
export const IMPORTS_FOLDER = 'Imports';

export function batchFolder(batchId: number): string {
  return `${IMPORTS_FOLDER}/Batch ${batchId}`;
}

/** What the database holds today, in the shape checkImportRows expects. */
export async function loadImportContext(
  prisma: PrismaClient,
  fileNames: Iterable<string>,
): Promise<ImportContext> {
  const [warehouses, clients, users, sops] = await Promise.all([
    prisma.warehouse.findMany({ select: { code: true, isActive: true } }),
    prisma.client.findMany({
      select: {
        code: true,
        name: true,
        isActive: true,
        mbdOwner: { select: { email: true } },
        warehouses: {
          where: { isActive: true },
          select: { warehouse: { select: { code: true } } },
        },
      },
    }),
    prisma.user.findMany({
      select: {
        email: true,
        isActive: true,
        team: { select: { key: true } },
        roles: { select: { role: { select: { key: true } } } },
      },
    }),
    prisma.sop.findMany({
      select: {
        code: true,
        title: true,
        versions: { select: { versionNo: true } },
        currentActiveVersion: { select: { versionNo: true, effectiveAt: true } },
      },
    }),
  ]);
  return {
    warehouses: new Map(warehouses.map((w) => [w.code, { isActive: w.isActive }])),
    clients: new Map(
      clients.map((c) => [
        c.code,
        {
          name: c.name,
          isActive: c.isActive,
          mbdOwnerEmail: c.mbdOwner?.email.toLowerCase() ?? null,
          warehouseCodes: new Set(c.warehouses.map((link) => link.warehouse.code)),
        },
      ]),
    ),
    users: new Map(
      users.map((u) => [
        u.email.toLowerCase(),
        { isActive: u.isActive, teamKey: u.team.key, roleKeys: u.roles.map((r) => r.role.key) },
      ]),
    ),
    existingSops: new Map(
      sops.map((s) => [
        s.code,
        {
          title: s.title,
          versionNos: new Set(s.versions.map((v) => v.versionNo)),
          active: s.currentActiveVersion
            ? {
                versionNo: s.currentActiveVersion.versionNo,
                effectiveDate: s.currentActiveVersion.effectiveAt
                  ? dateKeyOf(s.currentActiveVersion.effectiveAt)
                  : null,
              }
            : null,
        },
      ]),
    ),
    fileNames: new Set([...fileNames].map((name) => name.toLowerCase())),
    today: dateKeyOf(new Date()),
  };
}

export type DryRunOutcome = 'VALIDATED' | 'FAILED' | 'SKIPPED';

/**
 * imports.dry-run (C-11): checks every row and writes the problems, the totals and the
 * "Import error report". It changes no SOP, client or link. The worker runs it as a job;
 * the API tests call it directly.
 */
export async function runImportDryRun(input: {
  prisma: PrismaClient;
  store: LocalFileStore;
  batchId: number;
}): Promise<DryRunOutcome> {
  const { prisma, store, batchId } = input;
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch || batch.status !== 'DRY_RUN') return 'SKIPPED';

  const startedAt = new Date();
  let rows;
  try {
    rows = await readImportWorkbook(await store.readAll(batch.workbookKey));
  } catch (error) {
    if (!(error instanceof ImportReadError)) throw error;
    await prisma.$transaction([
      prisma.importBatch.update({
        where: { id: batchId },
        data: { status: 'FAILED', failureReason: error.message, checkedAt: startedAt },
      }),
      prisma.auditLog.create({
        data: {
          actorUserId: null,
          action: 'IMPORT_CHECK_FAILED',
          entityType: 'ImportBatch',
          entityId: String(batchId),
          afterValue: { reason: error.message },
        },
      }),
    ]);
    return 'FAILED';
  }

  const files = await prisma.importFile.findMany({
    where: { batchId },
    select: { originalName: true },
  });
  const context = await loadImportContext(
    prisma,
    files.map((f) => f.originalName),
  );
  const check = checkImportRows(rows, context);
  const reportKey = await store.save(
    `${batchFolder(batchId)}/Import error report ${batchId}.xlsx`,
    await writeErrorReport(rows, check),
  );

  await prisma.$transaction([
    prisma.importIssue.deleteMany({ where: { batchId } }),
    prisma.importIssue.createMany({
      data: check.issues.map((issue) => ({
        batchId,
        rowNumber: issue.rowNumber,
        column: issue.column,
        severity: issue.severity,
        message: issue.message.slice(0, 500),
      })),
    }),
    prisma.importBatch.update({
      where: { id: batchId },
      data: {
        status: 'VALIDATED',
        dryRunTotals: check.totals as unknown as Prisma.InputJsonValue,
        errorReportKey: reportKey,
        checkedAt: startedAt,
      },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: null,
        action: 'IMPORT_CHECKED',
        entityType: 'ImportBatch',
        entityId: String(batchId),
        afterValue: {
          rowsIn: check.totals.rowsIn,
          toImport: check.totals.created,
          unchanged: check.totals.unchanged,
          rejected: check.totals.rejected,
          warnings: check.totals.warnings,
        },
      },
    }),
  ]);
  return 'VALIDATED';
}
