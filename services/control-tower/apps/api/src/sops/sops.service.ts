import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@dss/db';
import {
  currentDocumentName,
  evidenceKey,
  LocalFileStore,
  notify,
  sha256Of,
  sopFolder,
  sopLink,
} from '@dss/server';
import {
  type CalendarOptions,
  type CreateSopRequest,
  draftCode,
  fileExtension,
  type FileKind,
  type ObsoleteListQuery,
  type ObsoleteListResponse,
  fileProblem,
  isDownloadable,
  isDownloadableKind,
  JOB_TYPES,
  mimeTypeOf,
  opensInBrowser,
  PERMISSIONS,
  SETTING_KEYS,
  slaIndicator,
  sopCode,
  type SopDetail,
  type SopListItem,
  type SopListQuery,
  type SopListResponse,
  sopScopeKey,
  type SopStageSummary,
  type StoredFileView,
  TEAM_KEYS,
  type UpdateSopRequest,
  type UploadFileRequest,
  versionCode,
} from '@dss/shared';
import { sopScope } from '../access/access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CalendarService } from '../calendar/calendar.service.js';
import type { Caller } from '../common/caller.js';
import type { ClientInfo } from '../common/client-info.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { PrismaService } from '../database/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { snapshotOf } from '../workflows/workflow-state.js';
import { isManager, WorkflowsService } from '../workflows/workflows.service.js';
import { obsoleteSinceByVersion } from './obsolete-since.js';

const named = { select: { id: true, code: true, name: true } } as const;

const listInclude = {
  warehouse: named,
  client: named,
  owner: { select: { id: true, fullName: true } },
  currentActiveVersion: { select: { code: true, versionNo: true } },
  versions: {
    where: { openKey: { not: null } },
    select: { code: true, versionNo: true, documentStatus: true },
  },
  workflows: {
    where: { runningKey: { not: null } },
    select: {
      currentStageNo: true,
      snapshot: true,
      tasks: {
        // Only the current stage is open; earlier drafts' tasks are closed.
        where: { status: { in: ['IN_PROGRESS', 'AWAITING_INPUT', 'ON_HOLD'] } },
        select: {
          stageNo: true,
          status: true,
          dueAt: true,
          pausedRemainingSeconds: true,
          assignee: { select: { fullName: true } },
        },
      },
    },
  },
} satisfies Prisma.SopInclude;

type SopRow = Prisma.SopGetPayload<{ include: typeof listInclude }>;

const fileInclude = {
  version: { select: { code: true } },
  draft: { select: { code: true } },
  stageTask: { select: { stageNo: true } },
  uploadedBy: { select: { fullName: true } },
} satisfies Prisma.StoredFileInclude;

type FileRow = Prisma.StoredFileGetPayload<{ include: typeof fileInclude }>;

function toFileView(f: FileRow): StoredFileView {
  return {
    id: f.id,
    kind: f.kind,
    originalName: f.originalName,
    sizeBytes: f.sizeBytes,
    scanStatus: f.scanStatus,
    isArchived: f.isArchived,
    versionCode: f.version?.code ?? null,
    draftCode: f.draft?.code ?? null,
    stageNo: f.stageTask?.stageNo ?? null,
    uploadedBy: f.uploadedBy.fullName,
    uploadedAt: f.uploadedAt.toISOString(),
    purgedAt: f.purgedAt?.toISOString() ?? null,
  };
}

interface SlaContext {
  now: Date;
  dueSoonDays: number;
  calendar: CalendarOptions;
}

function stageSummary(sop: SopRow, sla: SlaContext): SopStageSummary | null {
  const workflow = sop.workflows[0];
  const task = workflow?.tasks.find((t) => t.stageNo === workflow.currentStageNo);
  if (!workflow || !task) return null;
  const stage = snapshotOf(workflow).stages.find((s) => s.stageNo === task.stageNo);
  if (!stage) return null;
  return {
    stageNo: stage.stageNo,
    name: stage.name,
    teamKey: stage.teamKey,
    status: task.status,
    assignee: task.assignee?.fullName ?? null,
    dueAt: task.dueAt?.toISOString() ?? null,
    sla: slaIndicator(
      { ...task, dueAt: task.dueAt?.toISOString() ?? null },
      sla.now,
      sla.dueSoonDays,
      sla.calendar,
    ),
  };
}

function toListItem(sop: SopRow, sla: SlaContext): SopListItem {
  return {
    id: sop.id,
    code: sop.code,
    title: sop.title,
    level: sop.level,
    warehouse: sop.warehouse,
    client: sop.client,
    owner: sop.owner,
    activeVersion: sop.currentActiveVersion,
    openVersion: sop.versions[0] ?? null,
    stage: stageSummary(sop, sla),
    updatedAt: sop.updatedAt.toISOString(),
  };
}

/** Start of a Sri Lanka calendar day, for the date filters. */
function colomboDay(date: string, addDays = 0): Date {
  const start = new Date(`${date}T00:00:00+05:30`);
  return new Date(start.getTime() + addDays * 86_400_000);
}

function badField(field: string, message: string): BadRequestException {
  return new BadRequestException({ message, issues: [{ field, message }] });
}

export interface UploadedBytes {
  originalname: string;
  size: number;
  buffer: Buffer;
}

export interface DownloadFile {
  name: string;
  mimeType: string;
  size: number;
  key: string;
}

/**
 * The SOP library (Step 4): register, details, files and history.
 * Every query goes through sopScope, so an SOP outside the caller's scope answers 404.
 */
@Injectable()
export class SopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly calendar: CalendarService,
    private readonly workflows: WorkflowsService,
    private readonly store: LocalFileStore,
  ) {}

  private async slaContext(): Promise<SlaContext> {
    return {
      now: new Date(),
      dueSoonDays: await this.settings.getNumber(SETTING_KEYS.SLA_DUE_SOON_DAYS),
      calendar: { holidays: await this.calendar.holidaySet() },
    };
  }

  async list(caller: Caller, query: SopListQuery): Promise<SopListResponse> {
    const search = query.search;
    const where: Prisma.SopWhereInput = {
      AND: [
        sopScope(caller),
        search
          ? {
              OR: [
                { code: { contains: search } },
                { title: { contains: search } },
                { client: { name: { contains: search } } },
              ],
            }
          : {},
        query.warehouseId ? { warehouseId: query.warehouseId } : {},
        query.clientId ? { clientId: query.clientId } : {},
        query.level ? { level: query.level } : {},
        query.ownerUserId ? { ownerUserId: query.ownerUserId } : {},
        query.documentStatus
          ? { versions: { some: { documentStatus: query.documentStatus } } }
          : {},
        query.updatedFrom ? { updatedAt: { gte: colomboDay(query.updatedFrom) } } : {},
        query.updatedTo ? { updatedAt: { lt: colomboDay(query.updatedTo, 1) } } : {},
        query.stageNo || query.teamKey || query.assigneeUserId
          ? {
              workflows: {
                some: {
                  runningKey: { not: null },
                  ...(query.stageNo ? { currentStageNo: query.stageNo } : {}),
                  workItem: {
                    ...(query.teamKey ? { teamKey: query.teamKey } : {}),
                    ...(query.assigneeUserId ? { assigneeUserId: query.assigneeUserId } : {}),
                  },
                },
              },
            }
          : {},
      ],
    };
    const orderBy: Prisma.SopOrderByWithRelationInput =
      query.sort === 'updated' ? { updatedAt: query.order } : { [query.sort]: query.order };
    const db = this.prisma.client;
    const [total, sops, sla] = await Promise.all([
      db.sop.count({ where }),
      db.sop.findMany({
        where,
        include: listInclude,
        orderBy: [orderBy, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.slaContext(),
    ]);
    return {
      items: sops.map((sop) => toListItem(sop, sla)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The Obsolete SOPs library: every obsolete version in scope, with its final document.
   * "Obsolete since" is the effective day of the next version that took effect.
   */
  async listObsolete(caller: Caller, query: ObsoleteListQuery): Promise<ObsoleteListResponse> {
    const search = query.search;
    const where: Prisma.SopVersionWhereInput = {
      documentStatus: 'OBSOLETE',
      sop: {
        AND: [
          sopScope(caller),
          query.warehouseId ? { warehouseId: query.warehouseId } : {},
          query.clientId ? { clientId: query.clientId } : {},
          query.level ? { level: query.level } : {},
        ],
      },
      ...(search
        ? {
            OR: [
              { code: { contains: search } },
              { sop: { title: { contains: search } } },
              { sop: { client: { name: { contains: search } } } },
            ],
          }
        : {}),
    };
    const db = this.prisma.client;
    const [total, versions] = await Promise.all([
      db.sopVersion.count({ where }),
      db.sopVersion.findMany({
        where,
        include: {
          sop: { include: { warehouse: named, client: named } },
          files: {
            where: { kind: 'SOP_DOCUMENT' },
            include: fileInclude,
            orderBy: [{ uploadedAt: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
        orderBy: [{ sop: { code: 'asc' } }, { versionNo: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const obsoleteSince = await obsoleteSinceByVersion(db, [
      ...new Set(versions.map((v) => v.sopId)),
    ]);

    return {
      items: versions.map((v) => ({
        id: v.id,
        code: v.code,
        versionNo: v.versionNo,
        sop: { id: v.sop.id, code: v.sop.code, title: v.sop.title, level: v.sop.level },
        warehouse: v.sop.warehouse,
        client: v.sop.client,
        effectiveAt: v.effectiveAt?.toISOString() ?? null,
        obsoleteSince: obsoleteSince.get(v.id)?.toISOString() ?? null,
        source: v.reason === 'IMPORTED' ? 'IMPORTED' : 'SYSTEM',
        document: v.files[0] ? toFileView(v.files[0]) : null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async findInScope(caller: Caller, id: number) {
    const sop = await this.prisma.client.sop.findFirst({
      where: { AND: [{ id }, sopScope(caller)] },
      include: listInclude,
    });
    if (!sop) throw new NotFoundException('SOP not found');
    return sop;
  }

  async get(caller: Caller, id: number): Promise<SopDetail> {
    const sop = await this.findInScope(caller, id);
    const db = this.prisma.client;
    const [versions, files, history, workflow, sla] = await Promise.all([
      db.sopVersion.findMany({
        where: { sopId: id },
        include: {
          supersededBy: { select: { code: true } },
          drafts: { orderBy: { draftNo: 'asc' } },
        },
        orderBy: { versionNo: 'desc' },
      }),
      db.storedFile.findMany({
        where: { sopId: id },
        include: fileInclude,
        orderBy: { uploadedAt: 'desc' },
      }),
      db.auditLog.findMany({
        where: { entityType: 'Sop', entityId: String(id) },
        include: { actor: { select: { fullName: true } } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: 200,
      }),
      this.workflows.viewForSop(caller, id),
      this.slaContext(),
    ]);
    const item = toListItem(sop, sla);
    const running = workflow?.status === 'IN_PROGRESS';

    return {
      ...item,
      workflow,
      canStartWorkflow:
        !running &&
        caller.permissions.includes(PERMISSIONS.SOPS_MANAGE) &&
        (isManager(caller) || sop.ownerUserId === caller.id),
      startsNewVersion: item.openVersion === null,
      agreementClauseRef: sop.agreementClauseRef,
      createdAt: sop.createdAt.toISOString(),
      versions: versions.map((v) => ({
        id: v.id,
        code: v.code,
        versionNo: v.versionNo,
        documentStatus: v.documentStatus,
        reason: v.reason,
        reasonNote: v.reasonNote,
        effectiveAt: v.effectiveAt?.toISOString() ?? null,
        supersededBy: v.supersededBy?.code ?? null,
        addendumPending: v.addendumPending,
        createdAt: v.createdAt.toISOString(),
        drafts: v.drafts.map((d) => ({
          id: d.id,
          code: d.code,
          draftNo: d.draftNo,
          createdAt: d.createdAt.toISOString(),
        })),
      })),
      files: files.map(toFileView),
      history: history.map((h) => ({
        id: h.id,
        occurredAt: h.occurredAt.toISOString(),
        action: h.action,
        actor: h.actor?.fullName ?? null,
        detail: h.afterValue,
      })),
    };
  }

  /** The SOP owner is a member of the DSS (Solutions) team (BRS 2.1). */
  private async assertOwner(ownerUserId: number): Promise<void> {
    const owner = await this.prisma.client.user.findUnique({
      where: { id: ownerUserId },
      select: { isActive: true, team: { select: { key: true } } },
    });
    if (!owner?.isActive || owner.team.key !== TEAM_KEYS.DSS) {
      throw badField('ownerUserId', 'Choose an active member of the DSS team');
    }
  }

  /** Registers an SOP with version 1 and draft 1 (A-01, A-25). One SOP per slot (A-32). */
  async create(caller: Caller, body: CreateSopRequest, info: ClientInfo): Promise<SopDetail> {
    const db = this.prisma.client;
    const warehouse = await db.warehouse.findUnique({ where: { id: body.warehouseId } });
    if (!warehouse?.isActive) throw badField('warehouseId', 'Choose an active warehouse');

    let client: { id: number; code: string; name: string } | null = null;
    if (body.clientId !== null) {
      const found = await db.client.findUnique({
        where: { id: body.clientId },
        include: { warehouses: { where: { warehouseId: warehouse.id, isActive: true } } },
      });
      if (!found?.isActive) throw badField('clientId', 'Choose an active client');
      if (found.warehouses.length === 0) {
        throw badField(
          'clientId',
          `${found.code} is not linked to ${warehouse.code}. Link the warehouse on the client page first`,
        );
      }
      client = { id: found.id, code: found.code, name: found.name };
    }
    await this.assertOwner(body.ownerUserId);

    const code = sopCode(warehouse.code, client?.code ?? null);
    const scopeKey = sopScopeKey(warehouse.id, client?.id ?? null);
    const duplicate = `${code} already exists. There is one SOP per ${
      client ? 'client and warehouse' : 'warehouse for General SOPs'
    }; start a new version of it instead`;
    if (await db.sop.findUnique({ where: { scopeKey }, select: { id: true } })) {
      throw new ConflictException(duplicate);
    }

    let id: number;
    try {
      id = await db.$transaction(async (tx) => {
        const sop = await tx.sop.create({
          data: {
            code,
            scopeKey,
            level: body.level,
            warehouseId: warehouse.id,
            clientId: client?.id ?? null,
            title: body.title,
            ownerUserId: body.ownerUserId,
            agreementClauseRef: body.agreementClauseRef ?? null,
            createdById: caller.id,
          },
        });
        const version = await tx.sopVersion.create({
          data: {
            sopId: sop.id,
            versionNo: 1,
            code: versionCode(code, 1),
            reason: 'NEW_SOP',
            openKey: sop.id,
            createdById: caller.id,
          },
        });
        await tx.sopDraft.create({
          data: {
            versionId: version.id,
            draftNo: 1,
            code: draftCode(code, 1, 1),
            createdById: caller.id,
          },
        });
        await this.audit.record(
          {
            actorUserId: caller.id,
            action: 'SOP_CREATED',
            entityType: 'Sop',
            entityId: sop.id,
            after: {
              code,
              title: body.title,
              level: body.level,
              warehouse: warehouse.code,
              client: client?.code ?? null,
              ownerUserId: body.ownerUserId,
              version: version.code,
              draft: draftCode(code, 1, 1),
            },
            ipAddress: info.ipAddress,
          },
          tx,
        );
        return sop.id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(duplicate);
      throw error;
    }
    return this.get(caller, id);
  }

  async update(
    caller: Caller,
    id: number,
    body: UpdateSopRequest,
    info: ClientInfo,
  ): Promise<SopDetail> {
    const sop = await this.findInScope(caller, id);
    const db = this.prisma.client;
    const before = {
      title: sop.title,
      ownerUserId: sop.ownerUserId,
      agreementClauseRef: sop.agreementClauseRef,
    };
    if (body.ownerUserId !== undefined) await this.assertOwner(body.ownerUserId);

    await db.$transaction(async (tx) => {
      await tx.sop.update({ where: { id }, data: body });
      await this.audit.record(
        {
          actorUserId: caller.id,
          action: 'SOP_UPDATED',
          entityType: 'Sop',
          entityId: id,
          before,
          after: body,
          ipAddress: info.ipAddress,
        },
        tx,
      );
    });
    return this.get(caller, id);
  }

  /**
   * Stores a file in the library and queues its virus check (C-09, C-12).
   * An SOP document goes to the latest draft of the open version, in the Current folder.
   */
  async upload(
    caller: Caller,
    id: number,
    body: UploadFileRequest,
    file: UploadedBytes | undefined,
    info: ClientInfo,
  ): Promise<StoredFileView> {
    if (!file) throw badField('file', 'Choose a file to upload');
    const sop = await this.findInScope(caller, id);
    const db = this.prisma.client;
    await this.checkFile(file, body.kind);

    if (body.kind === 'SOP_DOCUMENT') {
      const locked = await this.workflows.lockedDraftStage(id);
      if (locked !== null) {
        throw new ConflictException(
          `The draft is under stage ${locked}. Send it back to stage 1 to change the document`,
        );
      }
    }

    const openVersion = await db.sopVersion.findFirst({
      where: { sopId: id, openKey: { not: null } },
      include: { drafts: { orderBy: { draftNo: 'desc' }, take: 1 } },
    });
    const version =
      openVersion ??
      (sop.currentActiveVersion
        ? await db.sopVersion.findUnique({
            where: { code: sop.currentActiveVersion.code },
            include: { drafts: { orderBy: { draftNo: 'desc' }, take: 1 } },
          })
        : null);
    if (body.kind === 'SOP_DOCUMENT' && !openVersion) {
      throw badField('kind', 'This SOP has no open version. Start a new version first');
    }
    const draft = body.kind === 'SOP_DOCUMENT' ? (openVersion?.drafts[0] ?? null) : null;
    const folder = { warehouseCode: sop.warehouse.code, clientName: sop.client?.name ?? null };
    const extension = fileExtension(file.originalname);
    const wantedKey =
      openVersion && draft
        ? `${sopFolder(folder, 'Current')}/${currentDocumentName({
            title: sop.title,
            versionNo: openVersion.versionNo,
            draftNo: draft.draftNo,
            extension,
          })}`
        : evidenceKey(folder, sop.title, version?.versionNo ?? 1, file.originalname);

    return this.storeFile(caller, id, file, info, {
      kind: body.kind,
      wantedKey,
      versionId: version?.id ?? null,
      draftId: draft?.id ?? null,
      stageTaskId: null,
    });
  }

  /**
   * Evidence of the current stage, such as the client confirmation of stage 4 (BR-08) or
   * the addendum of stage 7. Only the team of that stage can add it; it goes to Evidence.
   */
  async uploadStageFile(
    caller: Caller,
    workflowId: number,
    file: UploadedBytes | undefined,
    info: ClientInfo,
    purpose?: 'EVIDENCE' | 'SIGNATURE',
  ): Promise<StoredFileView> {
    if (!file) throw badField('file', 'Choose a file to upload');
    const target = await this.workflows.stageFileTarget(caller, workflowId, purpose);
    const sop = await this.findInScope(caller, target.sopId);
    await this.checkFile(file, target.kind);
    const version = await this.prisma.client.sopVersion.findUniqueOrThrow({
      where: { id: target.versionId },
      select: { versionNo: true },
    });
    const folder = { warehouseCode: sop.warehouse.code, clientName: sop.client?.name ?? null };
    const confirmation = target.stageKey === 'CLIENT_CONFIRMATION' && target.kind === 'EVIDENCE';
    return this.storeFile(
      caller,
      sop.id,
      file,
      info,
      {
        kind: target.kind,
        wantedKey: evidenceKey(folder, sop.title, version.versionNo, file.originalname),
        versionId: target.versionId,
        draftId: target.draftId,
        stageTaskId: target.stageTaskId,
      },
      confirmation
        ? async (tx, fileId) => {
            const { siteHeadUserId } = await tx.warehouse.findUniqueOrThrow({
              where: { id: sop.warehouse.id },
              select: { siteHeadUserId: true },
            });
            await notify(tx, {
              kind: 'CLIENT_CONFIRMATION_UPLOADED',
              recipients: [sop.ownerUserId, siteHeadUserId].filter((id) => id !== caller.id),
              keyFor: (userId) => `file:${fileId}:CLIENT_CONFIRMATION_UPLOADED:${userId}`,
              values: { sopCode: sop.code, sopTitle: sop.title, actorName: caller.fullName },
              link: sopLink(sop.id),
            });
          }
        : undefined,
    );
  }

  private async checkFile(file: UploadedBytes, kind: FileKind): Promise<void> {
    const maxSizeMb = await this.settings.getNumber(SETTING_KEYS.FILES_MAX_SIZE_MB);
    const problem = fileProblem(
      { name: file.originalname, size: file.size, head: file.buffer },
      kind,
      maxSizeMb,
    );
    if (problem) throw badField('file', problem);
  }

  /** Writes the file, then its row, scan job and audit row in one transaction. */
  private async storeFile(
    caller: Caller,
    sopId: number,
    file: UploadedBytes,
    info: ClientInfo,
    place: {
      kind: FileKind;
      wantedKey: string;
      versionId: number | null;
      draftId: number | null;
      stageTaskId: number | null;
    },
    afterStore?: (tx: Prisma.TransactionClient, fileId: number) => Promise<void>,
  ): Promise<StoredFileView> {
    const storageKey = await this.store.save(place.wantedKey, file.buffer);
    try {
      const stored = await this.prisma.client.$transaction(async (tx) => {
        const row = await tx.storedFile.create({
          data: {
            storageKey,
            originalName: file.originalname.slice(0, 255),
            mimeType: mimeTypeOf(file.originalname),
            sizeBytes: file.size,
            sha256: sha256Of(file.buffer),
            kind: place.kind,
            sopId,
            versionId: place.versionId,
            draftId: place.draftId,
            stageTaskId: place.stageTaskId,
            uploadedById: caller.id,
          },
          include: fileInclude,
        });
        await tx.job.create({
          data: { type: JOB_TYPES.FILE_SCAN, payload: { fileId: row.id } },
        });
        await tx.sop.update({ where: { id: sopId }, data: { updatedAt: new Date() } });
        await this.audit.record(
          {
            actorUserId: caller.id,
            action: 'FILE_UPLOADED',
            entityType: 'Sop',
            entityId: sopId,
            after: {
              fileId: row.id,
              kind: row.kind,
              name: row.originalName,
              sizeBytes: row.sizeBytes,
              sha256: row.sha256,
              draft: row.draft?.code ?? null,
              stageNo: row.stageTask?.stageNo ?? null,
            },
            ipAddress: info.ipAddress,
          },
          tx,
        );
        await afterStore?.(tx, row.id);
        return row;
      });
      return toFileView(stored);
    } catch (error) {
      await this.store.discardUnsaved(storageKey);
      throw error;
    }
  }

  /** A file can be downloaded once its virus check passed. Every download is audited. */
  /**
   * A file to download, or to open in the browser ("view": PDFs and pictures only).
   * A signature is never downloaded; it is only shown on the acknowledgement.
   */
  async prepareDownload(
    caller: Caller,
    id: number,
    fileId: number,
    info: ClientInfo,
    mode: 'download' | 'view' = 'download',
  ): Promise<DownloadFile> {
    await this.findInScope(caller, id);
    const file = await this.prisma.client.storedFile.findFirst({
      where: { id: fileId, sopId: id },
    });
    if (!file) throw new NotFoundException('File not found');
    if (file.purgedAt) {
      throw new GoneException(
        'This file was deleted after a backup. Ask the administrator for the backup copy',
      );
    }
    if (mode === 'download' && !isDownloadableKind(file.kind)) {
      throw new ForbiddenException(
        'A signature cannot be downloaded. It is shown with the site acknowledgement',
      );
    }
    if (mode === 'view' && !opensInBrowser(file.originalName)) {
      throw new BadRequestException('This file cannot be opened in the browser. Download it');
    }
    if (!isDownloadable(file.scanStatus)) {
      throw new ConflictException(
        file.scanStatus === 'INFECTED'
          ? 'The virus check found a threat in this file, so it is blocked'
          : 'The file is still being checked for viruses. Try again in a minute',
      );
    }
    if (!(await this.store.exists(file.storageKey))) {
      throw new NotFoundException(
        'The file is missing from the file store. Tell the administrator',
      );
    }
    await this.audit.record({
      actorUserId: caller.id,
      action: mode === 'view' ? 'FILE_VIEWED' : 'FILE_DOWNLOADED',
      entityType: 'Sop',
      entityId: id,
      after: { fileId: file.id, name: file.originalName },
      ipAddress: info.ipAddress,
    });
    return {
      name: file.originalName,
      mimeType: file.mimeType,
      size: file.sizeBytes,
      key: file.storageKey,
    };
  }
}
