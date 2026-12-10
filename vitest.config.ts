import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Points DATABASE_URL at the test database before any test file is imported.
    setupFiles: ['./test/setup.ts'],
  },
});
