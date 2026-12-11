import { repoRoot, testDatabaseUrl } from '../test-database.js';

/** Uploads of the volume run; never mixed with the e2e or development files. */
export const volumeFileStoreRoot = `${repoRoot}storage/file-store-volume`;

/** Where the load test writes its timings, inside the git-ignored storage folder. */
export const volumeResultsFile = `${repoRoot}storage/volume-results.json`;

/**
 * The volume run uses the e2e test database: the application account may only create and drop
 * that one, and both runs rebuild it from scratch, so the next pnpm test:e2e starts clean again.
 */
export function volumeDatabaseUrl(): string {
  return testDatabaseUrl();
}
