import type { PrismaClient } from '@dss/db';
import type { LocalFileStore, VirusScanner } from '@dss/server';
import type { Mailer } from '../mail/mailer.js';

/** What every job handler may use. Created once in main.ts. */
export interface JobContext {
  prisma: PrismaClient;
  mailer: Mailer;
  /** Start of the links in e-mails, for example http://localhost:5173 */
  webBaseUrl: string;
  /** The same file store the API saves uploads to (FILE_STORE_ROOT). */
  fileStore: LocalFileStore;
  scanner: VirusScanner;
}

export type JobHandler = (payload: unknown, context: JobContext) => Promise<void>;
