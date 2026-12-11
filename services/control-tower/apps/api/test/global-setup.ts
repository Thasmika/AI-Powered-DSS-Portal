import { execSync } from 'node:child_process';
import { chmod, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createPrismaClient } from '@dss/db';
import { repoRoot, testDatabaseUrl, testFileStoreRoot } from './test-database.js';

/** Archived files are read-only, so make everything writable before deleting. */
async function emptyFolder(folder: string): Promise<void> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isFile()) await chmod(path.join(entry.parentPath, entry.name), 0o666);
  }
  await rm(folder, { recursive: true, force: true });
}

/**
 * Runs once before the end-to-end tests: rebuilds the test database from the
 * migrations (including the audit triggers), then adds the seed data and the
 * made-up test users. Dropping the database is the only way to empty
 * audit_logs, which refuses UPDATE and DELETE.
 */
export async function setup(): Promise<void> {
  const url = testDatabaseUrl();
  const name = new URL(url).pathname.replace(/^\//, '');

  const prisma = createPrismaClient(url);
  await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${name}\``);
  await prisma.$executeRawUnsafe(
    `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
  );
  await prisma.$disconnect();
  await emptyFolder(testFileStoreRoot);

  const env = { ...process.env, DATABASE_URL: url, APP_ENV: 'test' };
  for (const command of [
    'pnpm --filter @dss/db migrate:deploy',
    'pnpm db:seed',
    'pnpm setup:dev-users',
  ]) {
    execSync(command, { cwd: repoRoot, env, stdio: 'pipe' });
  }
}
