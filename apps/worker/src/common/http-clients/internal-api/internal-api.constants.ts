/**
 * Callback delivery: retried on network errors, 429 and 5xx for about a minute (the BullMQ lock
 * auto-renews meanwhile). After that the stage throws, and a BullMQ retry or the API's
 * reconciler takes over.
 */
export const CALLBACK_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000];

/** Per request. complete/llm runs the finalize transaction, so allow it some time. */
export const CALLBACK_TIMEOUT_MS = 30_000;
