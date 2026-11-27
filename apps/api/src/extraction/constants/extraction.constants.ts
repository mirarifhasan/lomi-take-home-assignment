import type { AttemptStage } from '@lomi/shared';
import type { JobState } from 'bullmq';
import { AttemptStatus, VersionStatus } from '../../generated/prisma/enums.js';
import type { JobRetryPolicy } from '../types/extraction.types.js';

/** Attempt / version statuses that still accept worker callbacks (the fence). */
export const LIVE_ATTEMPT_STATUSES: AttemptStatus[] = [AttemptStatus.queued, AttemptStatus.running];
export const LIVE_VERSION_STATUSES: VersionStatus[] = [VersionStatus.queued, VersionStatus.extracting];

/** BullMQ job states that mean "the job is still on its way" — the reconciler leaves these alone. */
export const HEALTHY_JOB_STATES: ReadonlySet<JobState | 'missing' | 'unknown'> = new Set([
  'waiting',
  'delayed',
  'active',
  'prioritized',
  'waiting-children',
]);

/**
 * BullMQ retry policy per stage (set at enqueue time). Parse is cheap and deterministic, so a
 * single quick retry; the LLM is flaky and rate-limited, so exponential backoff.
 */
export const STAGE_JOB_OPTIONS: Record<AttemptStage, JobRetryPolicy> = {
  parse: { attempts: 2, backoff: { type: 'fixed', delay: 2_000 } },
  llm: { attempts: 3, backoff: { type: 'exponential', delay: 5_000 } },
};

/** Failed jobs stay in Redis this long so the reconciler can read their failedReason. */
export const FAILED_JOB_RETENTION_SECONDS = 7 * 24 * 3600;

/**
 * Re-dispatches allowed per (version, stage) after lost jobs (e.g. FLUSHALL while running).
 * Bounds the loop for a job that keeps disappearing; the version then becomes visibly `failed`.
 */
export const MAX_DISPATCHES_PER_STAGE = 3;
