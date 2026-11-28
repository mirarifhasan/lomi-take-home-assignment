import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type ApiSuccess,
  type CompleteLlmBody,
  type CompleteLlmResult,
  type CompleteParseBody,
  type CompleteParseResult,
  type FailAttemptBody,
  INTERNAL_TOKEN_HEADER,
  type StartAttemptResult,
  isApiError,
} from '@lomi/shared';
import type { EnvironmentVariables } from '../../../config/env.validation.js';
import { StageError, StaleAttemptError } from '../../errors/stage.errors.js';
import { CALLBACK_RETRY_DELAYS_MS, CALLBACK_TIMEOUT_MS, INTERNAL_ATTEMPTS_PATH } from './internal-api.constants.js';
import type { CallbackOutcome } from './internal-api.types.js';

/**
 * Transport for the API's internal callbacks (worker -> API) (POST /v1/internal/attempts/:id/...). Every endpoint is
 * idempotent, so a call whose response was lost is simply sent again.
 *   2xx       -> data
 *   409 / 404 -> StaleAttemptError (stop, change nothing)
 *   429 / 5xx / network -> retried for ~1 min, then StageError('callback_unreachable', retryable)
 *   other 4xx -> StageError('callback_rejected', permanent): a contract bug, retrying won't help
 */
@Injectable()
export class InternalApiClient {
  private readonly logger = new Logger(InternalApiClient.name);
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(config: ConfigService<EnvironmentVariables, true>) {
    this.baseUrl = config.get('API_INTERNAL_URL', { infer: true }).replace(/\/$/, '');
    this.token = config.get('INTERNAL_TOKEN', { infer: true });
  }

  start(attemptId: string, attempt: number): Promise<StartAttemptResult> {
    return this.post(attemptId, 'start', { try: attempt });
  }

  completeParse(attemptId: string, body: CompleteParseBody): Promise<CompleteParseResult> {
    return this.post(attemptId, 'complete/parse', body);
  }

  completeLlm(attemptId: string, body: CompleteLlmBody): Promise<CompleteLlmResult> {
    return this.post(attemptId, 'complete/llm', body);
  }

  async fail(attemptId: string, body: FailAttemptBody): Promise<void> {
    await this.post(attemptId, 'fail', body);
  }

  private async post<T>(attemptId: string, action: string, body: object): Promise<T> {
    const url = `${this.baseUrl}${INTERNAL_ATTEMPTS_PATH}/${attemptId}/${action}`;
    for (let i = 0; ; i++) {
      const outcome = await this.send(url, body);
      if (outcome.kind === 'ok') return outcome.data as T;
      if (outcome.kind === 'stale') throw new StaleAttemptError(`${action}: ${outcome.message}`);
      if (outcome.kind === 'rejected') {
        throw new StageError('callback_rejected', `${action} rejected by the API: ${outcome.message}`, false);
      }
      const delay = CALLBACK_RETRY_DELAYS_MS[i];
      if (delay === undefined) {
        throw new StageError('callback_unreachable', `${action} could not reach the API: ${outcome.message}`, true);
      }
      this.logger.warn(`${action} for attempt ${attemptId} failed (${outcome.message}); retrying in ${delay}ms`);
      await sleep(delay);
    }
  }

  private async send(url: string, body: object): Promise<CallbackOutcome> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [INTERNAL_TOKEN_HEADER]: this.token },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CALLBACK_TIMEOUT_MS),
      });
    } catch (err) {
      return { kind: 'transient', message: (err as Error).message };
    }

    const json: unknown = await res.json().catch(() => null);
    if (res.ok) return { kind: 'ok', data: (json as ApiSuccess<unknown> | null)?.data ?? null };

    const message = isApiError(json) ? json.errors.join('; ') : `HTTP ${res.status}`;
    if (res.status === 409 || res.status === 404) return { kind: 'stale', message };
    if (res.status === 429 || res.status >= 500) return { kind: 'transient', message };
    return { kind: 'rejected', message };
  }
}
