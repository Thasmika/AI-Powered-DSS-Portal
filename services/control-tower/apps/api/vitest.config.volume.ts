import { defineConfig } from 'vitest/config';

/** The volume and load test (Step 10): a separate database at the BRS design size. */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.volume-spec.ts'],
    globalSetup: ['./test/volume/global-setup.ts'],
    setupFiles: ['./test/volume/env-setup.ts'],
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 900_000,
  },
});
