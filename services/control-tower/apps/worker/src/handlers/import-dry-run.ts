import { runImportDryRun } from '@dss/server';
import { importDryRunPayloadSchema, JOB_TYPES } from '@dss/shared';
import { logger } from '../logger.js';
import type { JobContext } from './context.js';

/** imports.dry-run (C-11): checks an uploaded import workbook. Changes no SOP data. */
export async function importDryRun(payload: unknown, context: JobContext): Promise<void> {
  const { batchId } = importDryRunPayloadSchema.parse(payload);
  const outcome = await runImportDryRun({
    prisma: context.prisma,
    store: context.fileStore,
    batchId,
  });
  logger.info(`${JOB_TYPES.IMPORT_DRY_RUN}: batch ${batchId} ${outcome.toLowerCase()}`);
}
