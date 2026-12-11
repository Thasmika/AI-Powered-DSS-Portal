import { z } from 'zod';

/**
 * Backup, then delete (B-07). Nothing is deleted by default. The Admin or the DSS Manager may
 * delete the files of versions that became obsolete before a chosen day, after downloading a
 * backup of exactly those files. The records and the audit log are kept; the delete is audited.
 */

export const FILE_PURGE_STATUSES = ['READY', 'DOWNLOADED', 'DELETED', 'CANCELLED'] as const;
export type FilePurgeStatus = (typeof FILE_PURGE_STATUSES)[number];

export const FILE_PURGE_STATUS_LABELS: Record<FilePurgeStatus, string> = {
  READY: 'Backup ready to download',
  DOWNLOADED: 'Backup downloaded',
  DELETED: 'Files deleted',
  CANCELLED: 'Cancelled',
};

export const FILE_PURGE_AUDIT_ACTIONS = {
  PREPARED: 'FILE_PURGE_PREPARED',
  DOWNLOADED: 'FILE_PURGE_BACKUP_DOWNLOADED',
  DELETED: 'FILE_PURGE_FILES_DELETED',
  CANCELLED: 'FILE_PURGE_CANCELLED',
} as const;

const beforeSchema = z.iso.date({ message: 'Use the format YYYY-MM-DD' });

export const filePurgePreviewQuerySchema = z.strictObject({ before: beforeSchema });
export type FilePurgePreviewQuery = z.infer<typeof filePurgePreviewQuerySchema>;

export const createFilePurgeRequestSchema = z.strictObject({ before: beforeSchema });
export type CreateFilePurgeRequest = z.infer<typeof createFilePurgeRequestSchema>;

export const deleteFilePurgeRequestSchema = z.strictObject({
  backupNote: z
    .string()
    .trim()
    .min(3, 'Say where the backup is kept, in at least 3 characters')
    .max(500),
  confirm: z.literal(true, { message: 'Confirm that the backup is saved and opens' }),
});
export type DeleteFilePurgeRequest = z.infer<typeof deleteFilePurgeRequestSchema>;

/** What a backup for this day would hold. */
export interface FilePurgePreview {
  before: string;
  versionCount: number;
  fileCount: number;
  totalBytes: number;
}

export interface FilePurgeView {
  id: number;
  before: string;
  status: FilePurgeStatus;
  fileCount: number;
  totalBytes: number;
  backupNote: string | null;
  createdBy: string;
  createdAt: string;
  downloadedBy: string | null;
  downloadedAt: string | null;
  deletedBy: string | null;
  deletedAt: string | null;
}

/** The backup file name, for example "DSS file backup 3 before 2025-01-01.zip". */
export function filePurgeBackupName(id: number, before: string): string {
  return `DSS file backup ${id} before ${before}.zip`;
}
