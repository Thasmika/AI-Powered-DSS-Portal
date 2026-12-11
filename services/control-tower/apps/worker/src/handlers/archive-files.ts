import { obsoleteDocumentName, sopFolder } from '@dss/server';
import { dateKeyOf, fileArchivePayloadSchema, fileExtension, JOB_TYPES } from '@dss/shared';
import { logger } from '../logger.js';
import type { JobContext } from './context.js';

/**
 * files.archive (BR-10, A-07): after a version is published, every SOP document of the
 * SOP that is not the final draft of that version moves to the Obsolete folder, with
 * the archive date in its name, and becomes read-only. Files are never deleted (BR-11).
 *
 * Runs again safely: archived files are skipped. A file missing from the disk is logged
 * and left for the administrator, so one bad file does not block the others.
 */
export async function archiveFiles(payload: unknown, context: JobContext): Promise<void> {
  const { versionId } = fileArchivePayloadSchema.parse(payload);
  const { prisma, fileStore } = context;

  const version = await prisma.sopVersion.findUnique({
    where: { id: versionId },
    include: {
      sop: { include: { warehouse: true, client: true } },
      drafts: { orderBy: { draftNo: 'desc' }, take: 1 },
    },
  });
  if (!version || version.documentStatus !== 'ACTIVE') {
    logger.warn(
      `${JOB_TYPES.FILE_ARCHIVE}: version ${versionId} is missing or not Active, skipped`,
    );
    return;
  }
  const finalDraftId = version.drafts[0]?.id ?? null;
  const files = await prisma.storedFile.findMany({
    where: {
      sopId: version.sopId,
      kind: 'SOP_DOCUMENT',
      isArchived: false,
      NOT: finalDraftId === null ? undefined : { draftId: finalDraftId },
    },
    include: {
      version: { select: { versionNo: true } },
      draft: { select: { draftNo: true } },
    },
  });

  const folder = sopFolder(
    { warehouseCode: version.sop.warehouse.code, clientName: version.sop.client?.name ?? null },
    'Obsolete',
  );
  const archivedOn = dateKeyOf(new Date());
  for (const file of files) {
    if (!(await fileStore.exists(file.storageKey))) {
      logger.error(`${JOB_TYPES.FILE_ARCHIVE}: file ${file.id} is missing: ${file.storageKey}`);
      continue;
    }
    const target = `${folder}/${obsoleteDocumentName(
      {
        title: version.sop.title,
        versionNo: file.version?.versionNo ?? 0,
        draftNo: file.draft?.draftNo ?? 0,
        extension: fileExtension(file.originalName) || 'bin',
      },
      archivedOn,
    )}`;
    const storageKey = await fileStore.archive(file.storageKey, target);
    await prisma.$transaction([
      prisma.storedFile.update({
        where: { id: file.id },
        data: { storageKey, isArchived: true },
      }),
      prisma.auditLog.create({
        data: {
          actorUserId: null,
          action: 'FILE_ARCHIVED',
          entityType: 'Sop',
          entityId: String(version.sopId),
          afterValue: { fileId: file.id, from: file.storageKey, to: storageKey },
        },
      }),
    ]);
  }
  logger.info(`${JOB_TYPES.FILE_ARCHIVE}: ${files.length} file(s) archived for ${version.code}`);
}
