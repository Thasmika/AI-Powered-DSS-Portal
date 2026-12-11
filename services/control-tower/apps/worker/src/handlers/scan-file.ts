import { fileScanPayloadSchema, JOB_TYPES } from '@dss/shared';
import { logger } from '../logger.js';
import type { JobContext } from './context.js';

/**
 * files.scan (I-04): checks an uploaded file and records CLEAN, INFECTED or SKIPPED.
 * Only CLEAN and SKIPPED files can be downloaded. A scanner failure throws, so the
 * job runner tries again later and the file stays PENDING (blocked) meanwhile.
 */
export async function scanFile(payload: unknown, context: JobContext): Promise<void> {
  const { fileId } = fileScanPayloadSchema.parse(payload);
  const { prisma, fileStore, scanner } = context;

  const file = await prisma.storedFile.findUnique({ where: { id: fileId } });
  if (!file || file.scanStatus !== 'PENDING') {
    logger.warn(`${JOB_TYPES.FILE_SCAN}: file ${fileId} is missing or already checked, skipped`);
    return;
  }
  if (!(await fileStore.exists(file.storageKey))) {
    throw new Error(`File ${fileId} is missing from the file store: ${file.storageKey}`);
  }

  const result = await scanner.scan(fileStore.absolutePath(file.storageKey));
  await prisma.$transaction([
    prisma.storedFile.update({
      where: { id: fileId },
      data: { scanStatus: result.status, scanDetail: result.detail, scannedAt: new Date() },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: null,
        action: 'FILE_SCANNED',
        entityType: 'Sop',
        entityId: String(file.sopId),
        afterValue: {
          fileId,
          name: file.originalName,
          status: result.status,
          detail: result.detail,
        },
      },
    }),
  ]);
  if (result.status === 'INFECTED') {
    logger.warn(`${JOB_TYPES.FILE_SCAN}: file ${fileId} is infected and blocked`);
  }
}
