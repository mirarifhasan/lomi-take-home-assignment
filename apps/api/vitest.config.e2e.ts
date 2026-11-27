import { defineConfig } from 'vitest/config';

// Needs real Postgres + Redis: `docker compose up -d postgres redis` first.
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.e2e-spec.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
