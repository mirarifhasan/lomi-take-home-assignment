import type { AttemptErrorInfo, ParsedTextInfo } from '@lomi/shared';
import type { JobState } from 'bullmq';
import type { Prisma } from '../../generated/prisma/client.js';

/** Shape of document_versions.meta (jsonb). */
export interface VersionMeta {
  file: { original_name: string; mime_type: string; size: number; sha256: string };
  /** Set by the parse stage's completion; frozen afterwards. */
  text?: ParsedTextInfo;
  /** Set by a manual retry; the reconciler's lost-job budget counts attempts from here. */
  retried_at?: string;
}

/** Shape of extraction_attempts.error (jsonb). */
export type AttemptError = AttemptErrorInfo;

/** An attempt with its version and document: what the fence, finalize and job payloads need. */
export type AttemptWithVersion = Prisma.ExtractionAttemptGetPayload<{
  include: { version: { include: { document: true } } };
}>;

/** BullMQ's view of an attempt's job. 'missing' = no such job (never enqueued, or Redis lost it). */
export interface AttemptJobState {
  state: JobState | 'missing' | 'unknown';
  failedReason?: string;
}

export type JobRetryPolicy = { attempts: number; backoff: { type: 'fixed' | 'exponential'; delay: number } };

export interface ReconcileReport {
  checked: number;
  healthy: number;
  /** Queued attempts whose job was missing: re-added under the same jobId. */
  requeued: number;
  /** Running attempts whose job vanished: abandoned and dispatched again as a new attempt. */
  retried: number;
  /** Versions marked failed (job failed without a final callback, or dispatch budget exhausted). */
  failed: number;
}
