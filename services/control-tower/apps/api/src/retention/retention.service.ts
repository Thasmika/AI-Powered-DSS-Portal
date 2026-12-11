import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import { type BackupEntry, LocalFileStore } from '@dss/server';
import {
  type CreateFilePurgeRequest,
  dateKeyOf,
  type DeleteFilePurgeRequest,
  FILE_PURGE_AUDIT_ACTIONS,
  filePurgeBackupName,
  type FilePurgePreview,
  type FilePurgeView,
} from '@dss/shared';
import { AuditService } from '../audit/audit.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { PrismaService } from '../database/prisma.service.js';
import { obsoleteSinceByVersion } from '../sops/obsolete-since.js';

const purgeInclude = {
  createdBy: { select: { fullName: true } },
  downloadedBy: { select: { fullName: true } },
  deletedBy: { select: { fullName: true } },
} satisfies Prisma.FilePurgeInclude;

type PurgeRow = Prisma.FilePurgeGetPayload<{ include: typeof purgeInclude }>;

function toView(p: PurgeRow): FilePurgeView {
  return {
    id: p.id,
    before: p.beforeDate.toISOString().slice(0, 10),
    status: p.status,
    fileCount: p.fileCount,
    totalBytes: Number(p.totalBytes),
    backupNote: p.backupNote,
    createdBy: p.createdBy.fullName,
    createdAt: p.createdAt.toISOString(),
    downloadedBy: p.downloadedBy?.fullName ?? null,
    downloadedAt: p.downloadedAt?.toISOString() ?? null,
    deletedBy: p.deletedBy?.fullName ?? null,
    deletedAt: p.deletedAt?.toISOString() ?? null,
  };
}

/** Start of a Sri Lanka calendar day. */
function colomboDay(date: string): Date {
  return new Date(`${date}T00:00:00+05:30`);
}

export interface BackupDownload {
  name: string;
  entries: BackupEntry[];
}

/**
 * Backup, then delete (B-07). Nothing is deleted unless the Admin or the DSS Manager asks.
 * The files of versions that became obsolete before a chosen day are fixed in a backup, the
 * backup is downloaded, and only then are exactly those files deleted. Records stay.
 */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly store: LocalFileStore,
  ) {}

  private assertPast(before: string): void {
    if (before > dateKeyOf(new Date())) {
      throw new BadRequestException({
        message: 'Choose today or an earlier day',
        issues: [{ field: 'before', message: 'Choose today or an earlier day' }],
      });
    }
  }

  /** The obsolete versions and their files that have not been deleted yet. */
  private async candidates(before: string) {
    const cutoff = colomboDay(before);
    const since = await obsoleteSinceByVersion(this.prisma.client);
    const versionIds = [...since].filter(([, at]) => at < cutoff).map(([id]) => id);
    if (versionIds.length === 0) return { versionIds, files: [] };
    const inVersions = { in: versionIds };
    const files = await this.prisma.client.storedFile.findMany({
      where: {
        purgedAt: null,
        OR: [
          { versionId: inVersions },
          { draft: { versionId: inVersions } },
          { stageTask: { workflow: { versionId: inVersions } } },
        ],
      },
      select: { id: true, sizeBytes: true },
      orderBy: { id: 'asc' },
    });
    return { versionIds, files };
  }

  async preview(before: string): Promise<FilePurgePreview> {
    this.assertPast(before);
    const { versionIds, files } = await this.candidates(before);
    return {
      before,
      versionCount: versionIds.length,
      fileCount: files.length,
      totalBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
    };
  }

  async list(): Promise<FilePurgeView[]> {
    const purges = await this.prisma.client.filePurge.findMany({
      include: purgeInclude,
      orderBy: { id: 'desc' },
      take: 50,
    });
    return purges.map(toView);
  }

  private async find(id: number): Promise<PurgeRow> {
    const purge = await this.prisma.client.filePurge.findUnique({
      where: { id },
      include: purgeInclude,
    });
    if (!purge) throw new NotFoundException('Backup not found');
    return purge;
  }

  async create(
    caller: Caller,
    body: CreateFilePurgeRequest,
    info: ClientInfo,
  ): Promise<FilePurgeView> {
    this.assertPast(body.before);
    const { versionIds, files } = await this.candidates(body.before);
    if (files.length === 0) {
      throw new ConflictException('No files of versions obsolete before that day are left');
    }
    const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
    const purge = await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.filePurge.create({
        data: {
          beforeDate: new Date(`${body.before}T00:00:00Z`),
          fileCount: files.length,
          totalBytes: BigInt(totalBytes),
          createdById: caller.id,
          items: { create: files.map((f) => ({ storedFileId: f.id })) },
        },
        include: purgeInclude,
      });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: FILE_PURGE_AUDIT_ACTIONS.PREPARED,
          entityType: 'FilePurge',
          entityId: created.id,
          after: {
            before: body.before,
            versions: versionIds.length,
            files: files.length,
            totalBytes,
          },
          ipAddress: info.ipAddress,
        },
        tx,
      );
      return created;
    });
    return toView(purge);
  }

  /** The files to put in the zip. Only a backup that is not deleted or cancelled. */
  async backup(id: number): Promise<BackupDownload> {
    const purge = await this.find(id);
    if (purge.status !== 'READY' && purge.status !== 'DOWNLOADED') {
      throw new ConflictException('This backup is closed; prepare a new one');
    }
    const items = await this.prisma.client.filePurgeItem.findMany({
      where: { purgeId: id },
      include: {
        storedFile: {
          include: {
            sop: { select: { code: true } },
            version: { select: { code: true } },
            draft: { select: { version: { select: { code: true } } } },
            stageTask: {
              select: { workflow: { select: { version: { select: { code: true } } } } },
            },
          },
        },
      },
      orderBy: { storedFileId: 'asc' },
    });
    return {
      name: filePurgeBackupName(id, toView(purge).before),
      entries: items.map(({ storedFile: f }) => ({
        fileId: f.id,
        storageKey: f.storageKey,
        originalName: f.originalName,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        kind: f.kind,
        sopCode: f.sop.code,
        versionCode:
          f.version?.code ??
          f.draft?.version.code ??
          f.stageTask?.workflow.version.code ??
          'No version',
        uploadedAt: f.uploadedAt,
      })),
    };
  }

  /** Called once the whole zip has been sent. */
  async markDownloaded(caller: Caller, id: number, info: ClientInfo): Promise<void> {
    await this.prisma.client.$transaction(async (tx) => {
      const changed = await tx.filePurge.updateMany({
        where: { id, status: { in: ['READY', 'DOWNLOADED'] } },
        data: { status: 'DOWNLOADED', downloadedAt: new Date(), downloadedById: caller.id },
      });
      if (changed.count === 0) return;
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: FILE_PURGE_AUDIT_ACTIONS.DOWNLOADED,
          entityType: 'FilePurge',
          entityId: id,
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
  }

  /**
   * Deletes exactly the files in the backup, once it was downloaded. Each file is marked first
   * and its bytes removed after, so a record never claims a file that is gone without a mark.
   */
  async deleteFiles(
    caller: Caller,
    id: number,
    body: DeleteFilePurgeRequest,
    info: ClientInfo,
  ): Promise<FilePurgeView> {
    const purge = await this.find(id);
    if (purge.status !== 'DOWNLOADED') {
      throw new ConflictException(
        purge.status === 'READY'
          ? 'Download the backup first; the files are deleted only after that'
          : 'This backup is closed; prepare a new one',
      );
    }
    const claimed = await this.prisma.client.filePurge.updateMany({
      where: { id, status: 'DOWNLOADED' },
      data: {
        status: 'DELETED',
        deletedAt: new Date(),
        deletedById: caller.id,
        backupNote: body.backupNote,
      },
    });
    if (claimed.count === 0) throw new ConflictException('Someone else is deleting these files');

    const items = await this.prisma.client.filePurgeItem.findMany({
      where: { purgeId: id, storedFile: { purgedAt: null } },
      include: {
        storedFile: { select: { id: true, storageKey: true, originalName: true, sopId: true } },
      },
    });
    let deleted = 0;
    let alreadyGone = 0;
    const failed: number[] = [];
    const bySop = new Map<number, string[]>();
    for (const { storedFile: file } of items) {
      const now = new Date();
      await this.prisma.client.storedFile.update({
        where: { id: file.id },
        data: { purgedAt: now },
      });
      try {
        if (await this.store.deleteAfterBackup(file.storageKey)) deleted++;
        else alreadyGone++;
        bySop.set(file.sopId, [...(bySop.get(file.sopId) ?? []), file.originalName]);
      } catch (error) {
        this.logger.error(`File ${file.id} could not be deleted`, error as Error);
        failed.push(file.id);
        await this.prisma.client.storedFile.update({
          where: { id: file.id },
          data: { purgedAt: null },
        });
      }
    }

    await this.prisma.client.$transaction(async (tx) => {
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: FILE_PURGE_AUDIT_ACTIONS.DELETED,
          entityType: 'FilePurge',
          entityId: id,
          after: {
            deleted,
            alreadyGone,
            failedFileIds: failed,
            fileIds: items.map((i) => i.storedFile.id).filter((f) => !failed.includes(f)),
            backupNote: body.backupNote,
          },
          ipAddress: info.ipAddress,
        },
        tx,
      );
      for (const [sopId, names] of bySop) {
        await this.audit.record(
          {
            actorUserId: caller.id,
            action: FILE_PURGE_AUDIT_ACTIONS.DELETED,
            entityType: 'Sop',
            entityId: sopId,
            after: { backupId: id, files: names },
            ipAddress: info.ipAddress,
          },
          tx,
        );
      }
    });
    if (failed.length > 0) {
      await this.prisma.client.filePurge.update({
        where: { id },
        data: { status: 'DOWNLOADED', deletedAt: null, deletedById: null },
      });
    }
    return toView(await this.find(id));
  }

  async cancel(caller: Caller, id: number, info: ClientInfo): Promise<FilePurgeView> {
    await this.prisma.client.$transaction(async (tx) => {
      const changed = await tx.filePurge.updateMany({
        where: { id, status: { in: ['READY', 'DOWNLOADED'] } },
        data: { status: 'CANCELLED' },
      });
      if (changed.count === 0) {
        await this.find(id);
        throw new ConflictException('This backup is already closed');
      }
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: FILE_PURGE_AUDIT_ACTIONS.CANCELLED,
          entityType: 'FilePurge',
          entityId: id,
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return toView(await this.find(id));
  }
}
