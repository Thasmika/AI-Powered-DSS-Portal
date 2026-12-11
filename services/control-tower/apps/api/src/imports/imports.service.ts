import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  batchFolder,
  buildImportTemplate,
  currentDocumentName,
  IMPORTS_FOLDER,
  obsoleteDocumentName,
  loadImportContext,
  LocalFileStore,
  readImportWorkbook,
  sha256Of,
  sopFolder,
} from '@dss/server';
import {
  checkImportRows,
  dateKeyOf,
  draftCode,
  fileExtension,
  fileProblem,
  IMPORT_WORKBOOK_MAX_MB,
  type ImportBatchDetail,
  type ImportBatchSummary,
  type ImportFileView,
  type ImportTotals,
  JOB_TYPES,
  mimeTypeOf,
  type PlannedSop,
  SETTING_KEYS,
  type SignOffRequest,
  sopScopeKey,
  totalsBalance,
  versionCode,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import type { UploadedBytes } from '../sops/sops.service.js';
import { SettingsService } from '../settings/settings.service.js';

const batchInclude = {
  createdBy: { select: { fullName: true } },
  committedBy: { select: { fullName: true } },
  signedOffBy: { select: { fullName: true } },
} satisfies Prisma.ImportBatchInclude;

type BatchRow = Prisma.ImportBatchGetPayload<{ include: typeof batchInclude }>;

const ISSUES_SHOWN = 1000;

function toSummary(batch: BatchRow): ImportBatchSummary {
  return {
    id: batch.id,
    status: batch.status,
    workbookName: batch.workbookName,
    createdBy: batch.createdBy.fullName,
    createdAt: batch.createdAt.toISOString(),
    checkedAt: batch.checkedAt?.toISOString() ?? null,
    committedAt: batch.committedAt?.toISOString() ?? null,
    signedOffAt: batch.signedOffAt?.toISOString() ?? null,
    dryRun: (batch.dryRunTotals as ImportTotals | null) ?? null,
    result: (batch.resultTotals as ImportTotals | null) ?? null,
  };
}

function needsRecheck(batch: { filesChangedAt: Date | null; checkedAt: Date | null }): boolean {
  return Boolean(
    batch.filesChangedAt && (!batch.checkedAt || batch.filesChangedAt > batch.checkedAt),
  );
}

function badField(field: string, message: string): BadRequestException {
  return new BadRequestException({ message, issues: [{ field, message }] });
}

/** Start of a Sri Lanka calendar day. */
function colomboDay(date: string): Date {
  return new Date(`${date}T00:00:00+05:30`);
}

/**
 * The SOP register import (C-11): upload, dry run (worker), commit, sign-off.
 * The commit writes each row in its own transaction and skips SOP IDs that exist,
 * so running it again, or after a stop half way, never makes duplicates.
 */
@Injectable()
export class ImportsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly store: LocalFileStore,
  ) {}

  /** A commit cut off by a restart is safe to run again, because rows that exist are skipped. */
  async onApplicationBootstrap(): Promise<void> {
    const reset = await this.prisma.client.importBatch.updateMany({
      where: { status: 'COMMITTING' },
      data: { status: 'VALIDATED' },
    });
    if (reset.count > 0) {
      this.logger.warn(
        `${reset.count} import(s) were stopped part way; commit them again to finish`,
      );
    }
  }

  async template(): Promise<Buffer> {
    const warehouses = await this.prisma.client.warehouse.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      select: { code: true },
    });
    return buildImportTemplate(warehouses.map((w) => w.code));
  }

  async list(): Promise<ImportBatchSummary[]> {
    const batches = await this.prisma.client.importBatch.findMany({
      include: batchInclude,
      orderBy: { id: 'desc' },
      take: 100,
    });
    return batches.map(toSummary);
  }

  private async find(id: number): Promise<BatchRow> {
    const batch = await this.prisma.client.importBatch.findUnique({
      where: { id },
      include: batchInclude,
    });
    if (!batch) throw new NotFoundException('Import not found');
    return batch;
  }

  async get(id: number): Promise<ImportBatchDetail> {
    const batch = await this.find(id);
    const db = this.prisma.client;
    const [issues, issueCount, files] = await Promise.all([
      db.importIssue.findMany({
        where: { batchId: id },
        orderBy: [{ rowNumber: 'asc' }, { id: 'asc' }],
        take: ISSUES_SHOWN,
      }),
      db.importIssue.count({ where: { batchId: id } }),
      db.importFile.findMany({ where: { batchId: id }, orderBy: { originalName: 'asc' } }),
    ]);
    return {
      ...toSummary(batch),
      failureReason: batch.failureReason,
      needsRecheck: needsRecheck(batch),
      hasErrorReport: Boolean(batch.errorReportKey),
      committedBy: batch.committedBy?.fullName ?? null,
      signedOffBy: batch.signedOffBy?.fullName ?? null,
      signOffNote: batch.signOffNote,
      issues: issues.map((i) => ({
        rowNumber: i.rowNumber,
        column: i.column,
        severity: i.severity,
        message: i.message,
      })),
      issueCount,
      files: files.map((f): ImportFileView => ({
        id: f.id,
        originalName: f.originalName,
        sizeBytes: f.sizeBytes,
        uploadedAt: f.uploadedAt.toISOString(),
        used: f.storedFileId !== null,
      })),
    };
  }

  /** Stores the workbook and queues the dry run. */
  async create(
    caller: Caller,
    file: UploadedBytes | undefined,
    info: ClientInfo,
  ): Promise<ImportBatchDetail> {
    if (!file) throw badField('workbook', 'Choose the filled-in workbook');
    const problem =
      fileExtension(file.originalname) !== 'xlsx'
        ? 'The workbook must be an .xlsx file made from the template'
        : fileProblem(
            { name: file.originalname, size: file.size, head: file.buffer },
            'EVIDENCE',
            IMPORT_WORKBOOK_MAX_MB,
          );
    if (problem) throw badField('workbook', problem);

    const db = this.prisma.client;
    const batch = await db.importBatch.create({
      data: {
        workbookName: file.originalname.slice(0, 255),
        workbookKey: `${IMPORTS_FOLDER}/pending-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        workbookSha256: sha256Of(file.buffer),
        createdById: caller.id,
      },
    });
    let key: string;
    try {
      key = await this.store.save(`${batchFolder(batch.id)}/${file.originalname}`, file.buffer);
    } catch (error) {
      await db.importBatch.update({
        where: { id: batch.id },
        data: { status: 'FAILED', failureReason: 'The workbook could not be saved' },
      });
      throw error;
    }
    await db.$transaction(async (tx) => {
      await tx.importBatch.update({ where: { id: batch.id }, data: { workbookKey: key } });
      await tx.job.create({
        data: { type: JOB_TYPES.IMPORT_DRY_RUN, payload: { batchId: batch.id } },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'IMPORT_UPLOADED',
          entityType: 'ImportBatch',
          entityId: batch.id,
          after: { workbook: batch.workbookName, sha256: batch.workbookSha256 },
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(batch.id);
  }

  /** An SOP document for the File name column. Matched to rows by name, ignoring capitals. */
  async addFile(
    caller: Caller,
    id: number,
    file: UploadedBytes | undefined,
    info: ClientInfo,
  ): Promise<ImportFileView> {
    if (!file) throw badField('file', 'Choose a file to upload');
    const batch = await this.find(id);
    if (batch.status !== 'DRY_RUN' && batch.status !== 'VALIDATED') {
      throw new ConflictException('Files can only be added before the import is committed');
    }
    const maxSizeMb = await this.settings.getNumber(SETTING_KEYS.FILES_MAX_SIZE_MB);
    const problem = fileProblem(
      { name: file.originalname, size: file.size, head: file.buffer },
      'SOP_DOCUMENT',
      maxSizeMb,
    );
    if (problem) throw badField('file', problem);

    const db = this.prisma.client;
    const nameKey = file.originalname.toLowerCase().slice(0, 255);
    if (await db.importFile.findUnique({ where: { batchId_nameKey: { batchId: id, nameKey } } })) {
      throw new ConflictException(`${file.originalname} is already uploaded with this import`);
    }
    const key = await this.store.save(`${batchFolder(id)}/Files/${file.originalname}`, file.buffer);
    try {
      const saved = await db.$transaction(async (tx) => {
        const row = await tx.importFile.create({
          data: {
            batchId: id,
            originalName: file.originalname.slice(0, 255),
            nameKey,
            storageKey: key,
            sizeBytes: file.size,
            sha256: sha256Of(file.buffer),
            uploadedById: caller.id,
          },
        });
        await tx.importBatch.update({ where: { id }, data: { filesChangedAt: new Date() } });
        await this.audit.record(
          {
            actorUserId: caller.id,
            action: 'IMPORT_FILE_UPLOADED',
            entityType: 'ImportBatch',
            entityId: id,
            after: { name: row.originalName, sizeBytes: row.sizeBytes, sha256: row.sha256 },
            ipAddress: info.ipAddress,
          },
          tx,
        );
        return row;
      });
      return {
        id: saved.id,
        originalName: saved.originalName,
        sizeBytes: saved.sizeBytes,
        uploadedAt: saved.uploadedAt.toISOString(),
        used: false,
      };
    } catch (error) {
      await this.store.discardUnsaved(key);
      if (isUniqueViolation(error)) {
        throw new ConflictException(`${file.originalname} is already uploaded with this import`);
      }
      throw error;
    }
  }

  /** Runs the check again, for example after uploading the files. */
  async recheck(caller: Caller, id: number, info: ClientInfo): Promise<ImportBatchDetail> {
    const batch = await this.find(id);
    if (batch.status !== 'VALIDATED') {
      throw new ConflictException(
        batch.status === 'DRY_RUN'
          ? 'The check is already running'
          : 'Only a checked import that is not yet committed can be checked again',
      );
    }
    await this.prisma.client.$transaction(async (tx) => {
      await tx.importBatch.update({ where: { id }, data: { status: 'DRY_RUN' } });
      await tx.job.create({ data: { type: JOB_TYPES.IMPORT_DRY_RUN, payload: { batchId: id } } });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'IMPORT_RECHECK_REQUESTED',
          entityType: 'ImportBatch',
          entityId: id,
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(id);
  }

  async errorReport(id: number): Promise<{ key: string; name: string }> {
    const batch = await this.find(id);
    if (!batch.errorReportKey) throw new NotFoundException('The check has not finished yet');
    return { key: batch.errorReportKey, name: `Import error report ${id}.xlsx` };
  }

  /**
   * Writes every row the check accepts. The rows are checked again against today's data
   * first, so the commit never writes something the dry run would refuse.
   */
  async commit(caller: Caller, id: number, info: ClientInfo): Promise<ImportBatchDetail> {
    const batch = await this.find(id);
    if (batch.status !== 'VALIDATED') {
      throw new ConflictException(
        {
          COMMITTED:
            'This import is already committed. To load the same rows again, upload the workbook as a new import',
          COMMITTING: 'Someone else is committing this import',
          FAILED: 'This workbook could not be read. Fix it and upload it as a new import',
          DRY_RUN: 'Wait for the check to finish before committing',
        }[batch.status],
      );
    }
    if (needsRecheck(batch)) {
      throw new ConflictException(
        'Files were added after the last check. Run the check again first',
      );
    }

    const db = this.prisma.client;
    const claimed = await db.importBatch.updateMany({
      where: { id, status: 'VALIDATED' },
      data: { status: 'COMMITTING' },
    });
    if (claimed.count === 0) throw new ConflictException('Someone else is committing this import');

    try {
      const rows = await readImportWorkbook(await this.store.readAll(batch.workbookKey));
      const files = await db.importFile.findMany({ where: { batchId: id } });
      const context = await loadImportContext(
        db,
        files.map((f) => f.originalName),
      );
      const check = checkImportRows(rows, context);
      const filesByName = new Map(files.map((f) => [f.nameKey, f]));
      const [warehouses, users] = await Promise.all([
        db.warehouse.findMany({ select: { id: true, code: true } }),
        db.user.findMany({ select: { id: true, email: true } }),
      ]);
      const warehouseIds = new Map(warehouses.map((w) => [w.code, w.id]));
      const userIds = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));

      const totals: ImportTotals = structuredClone(check.totals);
      const lineOf = (p: PlannedSop) =>
        totals.lines.find((l) => l.warehouseCode === p.warehouseCode && l.level === p.level)!;
      let newClients = 0;
      let newLinks = 0;
      let filesAttached = 0;
      let oldVersions = 0;

      // Current versions first, so an Obsolete row finds the SOP its other row creates.
      const ordered = [...check.planned].sort((a, b) => Number(a.obsolete) - Number(b.obsolete));
      for (const planned of ordered) {
        const write = planned.obsolete
          ? this.writeObsoleteRow.bind(this)
          : this.writeRow.bind(this);
        const outcome = await write(caller, id, planned, {
          warehouseIds,
          userIds,
          file: planned.fileName ? filesByName.get(planned.fileName.toLowerCase()) : undefined,
          clientName:
            planned.newClient?.name ?? context.clients.get(planned.clientCode ?? '')?.name,
          info,
        });
        if (outcome.result === 'CREATED') {
          if (planned.obsolete) oldVersions++;
          if (outcome.newClient) newClients++;
          if (outcome.newLink) newLinks++;
          if (outcome.file) filesAttached++;
          continue;
        }
        const line = lineOf(planned);
        line.created--;
        totals.created--;
        if (outcome.result === 'EXISTS') {
          line.unchanged++;
          totals.unchanged++;
        } else {
          line.rejected++;
          totals.rejected++;
        }
      }
      totals.newClients = newClients;
      totals.newLinks = newLinks;
      totals.files = filesAttached;
      totals.oldVersions = oldVersions;

      await db.$transaction(async (tx) => {
        await tx.importBatch.update({
          where: { id },
          data: {
            status: 'COMMITTED',
            resultTotals: totals as unknown as Prisma.InputJsonValue,
            committedAt: new Date(),
            committedById: caller.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: caller.id,
            action: 'IMPORT_COMMITTED',
            entityType: 'ImportBatch',
            entityId: id,
            after: {
              rowsIn: totals.rowsIn,
              created: totals.created,
              unchanged: totals.unchanged,
              rejected: totals.rejected,
              newClients,
              newLinks,
              files: filesAttached,
              oldVersions,
            },
            ipAddress: info.ipAddress,
          },
          tx,
        );
      });
    } catch (error) {
      await db.importBatch.update({ where: { id }, data: { status: 'VALIDATED' } });
      throw error;
    }
    return this.get(id);
  }

  /** One row in one transaction: client, link, SOP, Active version, draft, file and audit rows. */
  private async writeRow(
    caller: Caller,
    batchId: number,
    planned: PlannedSop,
    lookups: {
      warehouseIds: Map<string, number>;
      userIds: Map<string, number>;
      file:
        | {
            id: number;
            storageKey: string;
            originalName: string;
            sizeBytes: number;
            sha256: string;
            uploadedById: number;
          }
        | undefined;
      clientName: string | undefined;
      info: ClientInfo;
    },
  ): Promise<{
    result: 'CREATED' | 'EXISTS' | 'FAILED';
    newClient?: boolean;
    newLink?: boolean;
    file?: boolean;
  }> {
    const { file, info } = lookups;
    const warehouseId = lookups.warehouseIds.get(planned.warehouseCode)!;
    const ownerUserId = lookups.userIds.get(planned.ownerEmail)!;
    const audit = (
      tx: Prisma.TransactionClient,
      action: string,
      entityType: string,
      entityId: number,
      after: unknown,
    ) =>
      this.audit.record(
        { actorUserId: caller.id, action, entityType, entityId, after, ipAddress: info.ipAddress },
        tx,
      );

    let movedKey: string | null = null;
    if (file) {
      const wanted = `${sopFolder(
        {
          warehouseCode: planned.warehouseCode,
          clientName: planned.clientCode ? (lookups.clientName ?? planned.clientCode) : null,
        },
        'Current',
      )}/${currentDocumentName({
        title: planned.title,
        versionNo: planned.versionNo,
        draftNo: 1,
        extension: fileExtension(file.originalName),
      })}`;
      movedKey = await this.store.move(file.storageKey, wanted);
    }

    try {
      const flags = await this.prisma.client.$transaction(
        async (tx) => {
          let clientId: number | null = null;
          let newClient = false;
          let newLink = false;
          if (planned.clientCode) {
            const existing = await tx.client.findUnique({ where: { code: planned.clientCode } });
            if (existing) clientId = existing.id;
            else {
              const mbdOwnerUserId = planned.newClient?.mbdOwnerEmail
                ? (lookups.userIds.get(planned.newClient.mbdOwnerEmail) ?? null)
                : null;
              const created = await tx.client.create({
                data: { code: planned.clientCode, name: planned.newClient!.name, mbdOwnerUserId },
              });
              clientId = created.id;
              newClient = true;
              await audit(tx, 'CLIENT_CREATED', 'Client', created.id, {
                code: created.code,
                name: created.name,
                mbdOwnerUserId,
                importBatchId: batchId,
              });
            }
            const link = await tx.clientWarehouse.findUnique({
              where: { clientId_warehouseId: { clientId, warehouseId } },
            });
            if (!link?.isActive) {
              await tx.clientWarehouse.upsert({
                where: { clientId_warehouseId: { clientId, warehouseId } },
                create: { clientId, warehouseId, isActive: true },
                update: { isActive: true },
              });
              newLink = true;
              await audit(tx, 'CLIENT_WAREHOUSE_LINKED', 'Client', clientId, {
                warehouse: planned.warehouseCode,
                importBatchId: batchId,
              });
            }
          }

          const sop = await tx.sop.create({
            data: {
              code: planned.code,
              scopeKey: sopScopeKey(warehouseId, clientId),
              level: planned.level,
              warehouseId,
              clientId,
              title: planned.title,
              ownerUserId,
              agreementClauseRef: planned.agreementClauseRef,
              createdById: caller.id,
            },
          });
          const version = await tx.sopVersion.create({
            data: {
              sopId: sop.id,
              versionNo: planned.versionNo,
              code: versionCode(planned.code, planned.versionNo),
              documentStatus: 'ACTIVE',
              reason: 'IMPORTED',
              reasonNote: `Imported from batch ${batchId}, row ${planned.rowNumber}`,
              effectiveAt: colomboDay(planned.effectiveDate),
              activeKey: sop.id,
              createdById: caller.id,
            },
          });
          const draft = await tx.sopDraft.create({
            data: {
              versionId: version.id,
              draftNo: 1,
              code: draftCode(planned.code, planned.versionNo, 1),
              createdById: caller.id,
            },
          });
          await tx.sop.update({
            where: { id: sop.id },
            data: { currentActiveVersionId: version.id },
          });

          let stored: { id: number } | null = null;
          if (file && movedKey) {
            stored = await tx.storedFile.create({
              data: {
                storageKey: movedKey,
                originalName: file.originalName,
                mimeType: mimeTypeOf(file.originalName),
                sizeBytes: file.sizeBytes,
                sha256: file.sha256,
                kind: 'SOP_DOCUMENT',
                sopId: sop.id,
                versionId: version.id,
                draftId: draft.id,
                uploadedById: file.uploadedById,
              },
            });
            await tx.importFile.update({
              where: { id: file.id },
              data: { storedFileId: stored.id },
            });
            await tx.job.create({
              data: { type: JOB_TYPES.FILE_SCAN, payload: { fileId: stored.id } },
            });
          }
          await audit(tx, 'SOP_IMPORTED', 'Sop', sop.id, {
            code: planned.code,
            title: planned.title,
            version: version.code,
            effectiveDate: planned.effectiveDate,
            importBatchId: batchId,
            row: planned.rowNumber,
            fileId: stored?.id ?? null,
          });
          return { newClient, newLink, file: Boolean(stored) };
        },
        { timeout: 30_000 },
      );
      return { result: 'CREATED', ...flags };
    } catch (error) {
      if (file && movedKey) await this.store.move(movedKey, file.storageKey).catch(() => undefined);
      if (isUniqueViolation(error)) return { result: 'EXISTS' };
      this.logger.error(
        `Import ${batchId} row ${planned.rowNumber} could not be saved`,
        error as Error,
      );
      return { result: 'FAILED' };
    }
  }

  /**
   * One Obsolete row in one transaction (B-21): an older version of an SOP that exists, with
   * draft 1 and its file, which goes straight to the Obsolete folder as read-only.
   */
  private async writeObsoleteRow(
    caller: Caller,
    batchId: number,
    planned: PlannedSop,
    lookups: Parameters<ImportsService['writeRow']>[3],
  ): Promise<{
    result: 'CREATED' | 'EXISTS' | 'FAILED';
    newClient?: boolean;
    newLink?: boolean;
    file?: boolean;
  }> {
    const { file, info } = lookups;
    const sop = await this.prisma.client.sop.findUnique({
      where: { code: planned.code },
      include: { warehouse: { select: { code: true } }, client: { select: { name: true } } },
    });
    if (!sop || !file) {
      this.logger.error(
        `Import ${batchId} row ${planned.rowNumber}: ${planned.code} or its file is missing`,
      );
      return { result: 'FAILED' };
    }
    const target = `${sopFolder(
      { warehouseCode: sop.warehouse.code, clientName: sop.client?.name ?? null },
      'Obsolete',
    )}/${obsoleteDocumentName(
      {
        title: sop.title,
        versionNo: planned.versionNo,
        draftNo: 1,
        extension: fileExtension(file.originalName),
      },
      dateKeyOf(new Date()),
    )}`;
    const archivedKey = await this.store.move(file.storageKey, target);

    try {
      await this.prisma.client.$transaction(
        async (tx) => {
          const version = await tx.sopVersion.create({
            data: {
              sopId: sop.id,
              versionNo: planned.versionNo,
              code: versionCode(planned.code, planned.versionNo),
              documentStatus: 'OBSOLETE',
              reason: 'IMPORTED',
              reasonNote: `Older version imported from batch ${batchId}, row ${planned.rowNumber}`,
              effectiveAt: colomboDay(planned.effectiveDate),
              createdById: caller.id,
            },
          });
          const draft = await tx.sopDraft.create({
            data: {
              versionId: version.id,
              draftNo: 1,
              code: draftCode(planned.code, planned.versionNo, 1),
              createdById: caller.id,
            },
          });
          const stored = await tx.storedFile.create({
            data: {
              storageKey: archivedKey,
              originalName: file.originalName,
              mimeType: mimeTypeOf(file.originalName),
              sizeBytes: file.sizeBytes,
              sha256: file.sha256,
              kind: 'SOP_DOCUMENT',
              isArchived: true,
              sopId: sop.id,
              versionId: version.id,
              draftId: draft.id,
              uploadedById: file.uploadedById,
            },
          });
          await tx.importFile.update({ where: { id: file.id }, data: { storedFileId: stored.id } });
          await tx.job.create({
            data: { type: JOB_TYPES.FILE_SCAN, payload: { fileId: stored.id } },
          });
          await this.audit.record(
            {
              actorUserId: caller.id,
              action: 'SOP_OLD_VERSION_IMPORTED',
              entityType: 'Sop',
              entityId: sop.id,
              after: {
                version: version.code,
                effectiveDate: planned.effectiveDate,
                importBatchId: batchId,
                row: planned.rowNumber,
                fileId: stored.id,
              },
              ipAddress: info.ipAddress,
            },
            tx,
          );
        },
        { timeout: 30_000 },
      );
      await this.store.makeReadOnly(archivedKey);
      return { result: 'CREATED', file: true };
    } catch (error) {
      await this.store.move(archivedKey, file.storageKey).catch(() => undefined);
      if (isUniqueViolation(error)) return { result: 'EXISTS' };
      this.logger.error(
        `Import ${batchId} row ${planned.rowNumber} could not be saved`,
        error as Error,
      );
      return { result: 'FAILED' };
    }
  }

  /** The DSS Manager confirms the totals match the source register (C-11). */
  async signOff(
    caller: Caller,
    id: number,
    body: SignOffRequest,
    info: ClientInfo,
  ): Promise<ImportBatchDetail> {
    const batch = await this.find(id);
    if (batch.status !== 'COMMITTED')
      throw new ConflictException('Only a committed import can be signed off');
    if (batch.signedOffAt) throw new ConflictException('This import is already signed off');
    const totals = batch.resultTotals as ImportTotals | null;
    if (!totals || !totalsBalance(totals)) {
      throw new ConflictException(
        'The totals do not add up; tell the developer before signing off',
      );
    }
    await this.prisma.client.$transaction(async (tx) => {
      await tx.importBatch.update({
        where: { id },
        data: { signedOffAt: new Date(), signedOffById: caller.id, signOffNote: body.note || null },
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'IMPORT_SIGNED_OFF',
          entityType: 'ImportBatch',
          entityId: id,
          after: {
            rowsIn: totals.rowsIn,
            created: totals.created,
            unchanged: totals.unchanged,
            rejected: totals.rejected,
            note: body.note ?? null,
          },
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(id);
  }
}
