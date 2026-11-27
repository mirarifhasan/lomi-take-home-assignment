import os from 'node:os';
import path from 'node:path';

/**
 * Isolated e2e environment: its own database (lomi_test) and Redis DB index 1, so tests never touch
 * dev data and the running docker worker (Redis DB 0) never picks up test jobs.
 * Needs `docker compose up -d postgres redis`.
 */
export const E2E_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://lomi:lomi@localhost:5442/lomi_test',
  REDIS_URL: 'redis://localhost:6389/1',
  STORAGE_ROOT: path.join(os.tmpdir(), 'lomi-e2e-storage'),
  INTERNAL_TOKEN: 'e2e-internal-token',
  RECONCILE_INTERVAL_MS: '0', // tests drive reconcileOnce() themselves
} as const;
