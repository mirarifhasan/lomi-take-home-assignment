import type { LlmCandidate } from './values.js';

/**
 * Worker -> API internal callbacks: POST /v1/internal/attempts/:id/{start,complete/parse,complete/llm,fail}.
 * Every callback is fenced by the attempt's status: a 409 means "stop — this attempt is no longer
 * current" (superseded, cancelled, already finished). Runtime validation: `@lomi/shared/dto`.
 */
export const INTERNAL_TOKEN_HEADER = 'x-internal-token';

/** Label of the worker's prompt template; stored per attempt for debuggability. */
export const PROMPT_VERSION = '2026-11-27.1';

export interface StartAttemptBody {
  /** BullMQ attempt number (1-based) of this delivery. */
  try: number;
}
export interface StartAttemptResult {
  proceed: true;
}

export interface ParsedTextInfo {
  sha256: string;
  /** e.g. "unpdf@2.2.3" — offsets are only meaningful for the parser that produced the text. */
  parser: string;
  pages: number;
  chars: number;
}

export interface CompleteParseBody {
  text: ParsedTextInfo;
}
export interface CompleteParseResult {
  next_attempt_id: string;
}

export interface CompleteLlmBody {
  /** Exactly what was sent to the model (brief: keep the prompt per extraction). */
  prompt: Record<string, unknown>;
  /** Raw model response (brief: keep the raw response per extraction). */
  response: Record<string, unknown>;
  /** e.g. { model, usage: { input_tokens, output_tokens } }. */
  meta: Record<string, unknown>;
  candidates: LlmCandidate[];
}
export interface CompleteLlmResult {
  version_status: string;
}

export interface AttemptErrorInfo {
  code: string;
  message: string;
}

export interface FailAttemptBody {
  error: AttemptErrorInfo;
  retryable: boolean;
  /** true => no more BullMQ retries for this attempt; the version becomes `failed`. */
  final: boolean;
  prompt?: Record<string, unknown>;
  response?: Record<string, unknown>;
}
