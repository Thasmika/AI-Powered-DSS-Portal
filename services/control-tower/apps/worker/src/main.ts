import { hostname } from 'node:os';
import { config } from 'dotenv';
import { createPrismaClient } from '@dss/db';
import {
  createScanner,
  fileStoreRootFrom,
  LocalFileStore,
  scannerKindFrom,
  type VirusScanner,
} from '@dss/server';
import { JobRunner } from './job-runner.js';
import { logger } from './logger.js';
import { readMailConfig } from './mail/mail-config.js';
import { createMailer } from './mail/mailer.js';

// Load the shared .env at the project root
config({ path: '../../.env', quiet: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  logger.error('Missing required setting in .env: DATABASE_URL');
  process.exit(1);
}

const webBaseUrl = process.env.WEB_BASE_URL;
if (!webBaseUrl) {
  logger.error('Missing required setting in .env: WEB_BASE_URL');
  process.exit(1);
}

let mailConfig;
try {
  mailConfig = readMailConfig(process.env);
} catch (error) {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
logger.info(
  `Mail: ${mailConfig.transport} sender` +
    (mailConfig.redirectTo ? `, every message redirected to ${mailConfig.redirectTo}` : ''),
);

let fileStore: LocalFileStore;
let scanner: VirusScanner;
try {
  fileStore = new LocalFileStore(
    fileStoreRootFrom(process.env.FILE_STORE_ROOT, process.env.APP_ENV, '../../storage/file-store'),
  );
  scanner = createScanner(scannerKindFrom(process.env.VIRUS_SCANNER, process.env.APP_ENV));
} catch (error) {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
logger.info(`File store: ${fileStore.root}; virus check: ${scanner.kind}`);

const prisma = createPrismaClient(databaseUrl);

try {
  await prisma.$queryRaw`SELECT 1`;
  logger.info('Connected to the database');
} catch (error) {
  logger.error('Cannot connect to the database. Check DATABASE_URL in .env', error);
  process.exit(1);
}

const runner = new JobRunner(prisma, {
  workerId: process.env.WORKER_ID ?? `worker-${hostname()}-${process.pid}`,
  pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS ?? 5000),
  context: { prisma, mailer: createMailer(mailConfig), webBaseUrl, fileStore, scanner },
});

function shutdown(signal: string): void {
  logger.info(`Received ${signal}: finishing the current job, then stopping`);
  runner.stop();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

await runner.run();
await prisma.$disconnect();
logger.info('Worker stopped');
