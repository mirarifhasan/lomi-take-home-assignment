/**
 * The API answered 409 (or 404): this attempt is no longer current (superseded, cancelled,
 * already finished, or gone). The worker stops quietly and the job completes without retrying.
 */
export class StaleAttemptError extends Error {
  override readonly name = 'StaleAttemptError';
}

/**
 * A classified failure of one stage. `retryable` decides whether BullMQ tries the stage again;
 * prompt/response are kept on the attempt row when the LLM was already called.
 */
export class StageError extends Error {
  override readonly name = 'StageError';

  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly extra: { prompt?: Record<string, unknown>; response?: Record<string, unknown> } = {},
  ) {
    super(message);
  }
}
