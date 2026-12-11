import { JOB_TYPES } from '@dss/shared';
import { archiveFiles } from './archive-files.js';
import type { JobHandler } from './context.js';
import { sendPasswordLink } from './send-password-link.js';
import { importDryRun } from './import-dry-run.js';
import { scanFile } from './scan-file.js';
import { sendNotificationEmail } from './send-notification-email.js';
import { sessionCleanup } from './session-cleanup.js';
import { slaScan } from './sla-scan.js';
import { systemPing } from './system-ping.js';
import { weeklyReport } from './weekly-report.js';

export type { JobContext, JobHandler } from './context.js';

export const handlers: Record<string, JobHandler> = {
  [JOB_TYPES.SYSTEM_PING]: systemPing,
  [JOB_TYPES.AUTH_SEND_PASSWORD_LINK]: sendPasswordLink,
  [JOB_TYPES.FILE_SCAN]: scanFile,
  [JOB_TYPES.IMPORT_DRY_RUN]: importDryRun,
  [JOB_TYPES.FILE_ARCHIVE]: archiveFiles,
  [JOB_TYPES.NOTIFICATION_EMAIL]: sendNotificationEmail,
  [JOB_TYPES.SLA_SCAN]: slaScan,
  [JOB_TYPES.SESSION_CLEANUP]: sessionCleanup,
  [JOB_TYPES.WEEKLY_REPORT]: weeklyReport,
};
