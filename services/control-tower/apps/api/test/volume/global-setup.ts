import { execSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createPrismaClient } from '@dss/db';
import { repoRoot } from '../test-database.js';
import { generateVolume } from './generate.js';
import { volumeDatabaseUrl, volumeFileStoreRoot } from './volume-database.js';

/** Builds the volume database from the migrations and the seed, then fills it (generate.ts). */
export async function setup(): Promise<void> {
  const url = volumeDatabaseUrl();
  const name = new URL(url).pathname.replace(/^\//, '');

  const admin = createPrismaClient(url);
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${name}\``);
  await admin.$executeRawUnsafe(
    `CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
  );
  await admin.$disconnect();
  await rm(volumeFileStoreRoot, { recursive: true, force: true });

  const env = { ...process.env, DATABASE_URL: url, APP_ENV: 'test' };
  for (const command of [
    'pnpm --filter @dss/db migrate:deploy',
    'pnpm db:seed',
    'pnpm setup:dev-users',
  ]) {
    execSync(command, { cwd: repoRoot, env, stdio: 'pipe' });
  }

  const db = createPrismaClient(url);
  try {
    const summary = await generateVolume(db);
    console.log('Volume data:', JSON.stringify(summary));
  } finally {
    await db.$disconnect();
  }
}
