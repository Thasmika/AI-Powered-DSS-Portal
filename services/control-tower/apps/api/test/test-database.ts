import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** Uploads made by the tests; emptied before every run. Inside the git-ignored storage folder. */
export const testFileStoreRoot = `${repoRoot}storage/file-store-test`;

/** The values in .env, read without changing process.env. */
export function readDotEnv(): Record<string, string | undefined> {
  return parseEnv(readFileSync(`${repoRoot}.env`, 'utf8'));
}

function databaseName(url: string): string {
  return new URL(url).pathname.replace(/^\//, '');
}

/**
 * Reads TEST_DATABASE_URL and refuses anything that is not clearly a test
 * database, because the end-to-end tests delete and recreate it.
 */
export function testDatabaseUrl(): string {
  const env = readDotEnv();
  const url = env.TEST_DATABASE_URL;
  if (!url) throw new Error('Add TEST_DATABASE_URL to .env to run the end-to-end tests');

  const name = databaseName(url);
  const devName = env.DATABASE_URL ? databaseName(env.DATABASE_URL) : '';
  if (!name.endsWith('_test') || name === devName) {
    throw new Error(`TEST_DATABASE_URL must point to a database ending in _test (got "${name}")`);
  }
  return url;
}
