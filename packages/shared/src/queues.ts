import type { DocumentType, FieldType } from './fields.js';

/**
 * Two queues, chained by the API (never by the worker):
 *   parse: original.pdf -> parsed.txt   (cheap, deterministic, CPU-bound)
 *   llm:   parsed.txt   -> candidates   (slow, costly, rate-limited)
 * jobId is always the extraction attempt id.
 * Runtime validation of these payloads: `@lomi/shared/dto` (class-validator).
 */
export const AttemptStage = { parse: 'parse', llm: 'llm' } as const;
export type AttemptStage = (typeof AttemptStage)[keyof typeof AttemptStage];

/** Queue name per stage (identical today; kept separate so a queue can be renamed independently). */
export const QUEUES = { parse: 'parse', llm: 'llm' } as const satisfies Record<AttemptStage, string>;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface StoredFile {
  /** Relative to STORAGE_ROOT. */
  path: string;
  sha256: string;
}

export interface ParseJob {
  attempt_id: string;
  document_id: string;
  version_id: string;
  file: StoredFile;
  /** Where the worker writes parsed.txt (chosen by the API). */
  text_path: string;
}

export interface JobField {
  key: string;
  type: FieldType;
  description: string;
}

export interface LlmJob {
  attempt_id: string;
  document_id: string;
  version_id: string;
  document_type: DocumentType;
  text: StoredFile;
  fields: JobField[];
  prompt_version: string;
}
