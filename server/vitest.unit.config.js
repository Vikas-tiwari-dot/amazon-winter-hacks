import { defineConfig } from 'vitest/config';

// Unit tests only: no database required.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/unit/**/*.test.js'],
  },
});
