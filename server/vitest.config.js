import { defineConfig } from 'vitest/config';

// Full suite (unit + DB integration). Needs PostgreSQL: see TEST_DATABASE_URL in .env.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    globalSetup: ['./tests/globalSetup.js'],
    fileParallelism: false, // integration tests share one database
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
