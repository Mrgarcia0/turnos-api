import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Points DATABASE_URL at the test database before any test file is imported.
    setupFiles: ['./test/setup.ts'],
    // Every test file shares the same database, so they must not run at the same
    // time: one file's TRUNCATE would wipe the rows another file is using.
    fileParallelism: false,
  },
});
