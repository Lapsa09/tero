import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['apps/**/*.test.{ts,tsx}', 'packages/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
    },
    testTimeout: 20_000,
    hookTimeout: 60_000,
    // Integration tests share one Postgres database and reset it per file.
    fileParallelism: false,
  },
});
