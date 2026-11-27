import { defineConfig } from 'vitest/config';
import { E2E_ENV } from './test/setup/e2e-env.js';

// Needs `docker compose up -d postgres redis`. Uses an isolated DB (lomi_test) and Redis DB 1.
export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/setup/global-setup.ts'],
    env: { ...E2E_ENV },
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
