import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import type { LlmCandidate } from '@lomi/shared';
import { StageError } from '../../common/errors/stage.errors.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import {
  LLM_EFFORT,
  LLM_MAX_TOKENS,
  LLM_SDK_MAX_RETRIES,
  LLM_TIMEOUT_MS,
} from '../constants/llm.constants.js';
import type { ExtractionRequest, ExtractionResult, Extractor } from '../types/llm.types.js';
import { PromptService } from './prompt.service.js';

/**
 * Claude via the Messages API with structured output (`output_config.format` = JSON schema).
 *
 *   429 / 5xx / 529 / timeout / connection -> retryable  (BullMQ retries the llm stage only)
 *   other 4xx (bad key, bad request)       -> permanent  (`failed`, retry after fixing config)
 *   refusal / max_tokens / invalid output  -> permanent, with prompt + response kept on the attempt
 */
@Injectable()
export class AnthropicExtractor implements Extractor {
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(
    config: ConfigService<EnvironmentVariables, true>,
    private readonly prompts: PromptService,
  ) {
    const apiKey = config.get('ANTHROPIC_API_KEY', { infer: true });
    this.model = config.get('LLM_MODEL', { infer: true });
    // No key: the worker still boots (parse keeps working) and each llm attempt fails visibly.
    this.client = apiKey
      ? new Anthropic({ apiKey, timeout: LLM_TIMEOUT_MS, maxRetries: LLM_SDK_MAX_RETRIES })
      : null;
  }

  async extract(request: ExtractionRequest): Promise<ExtractionResult> {
    if (!this.client) {
      throw new StageError('llm_not_configured', 'ANTHROPIC_API_KEY is not set (or use LLM_PROVIDER=fake)', false);
    }
    const built = this.prompts.build(request);
    const params = {
      model: this.model,
      max_tokens: LLM_MAX_TOKENS,
      system: built.system,
      messages: [{ role: 'user' as const, content: built.user }],
      output_config: { effort: LLM_EFFORT, format: { type: 'json_schema' as const, schema: built.schema } },
    };
    const prompt = { ...params, prompt_version: request.prompt_version };

    const startedAt = Date.now();
    const message = await this.client.messages
      .stream(params)
      .finalMessage()
      .catch((err: unknown) => {
        throw this.classifyError(err, prompt);
      });
    const response = JSON.parse(JSON.stringify(message)) as Record<string, unknown>;

    if (message.stop_reason === 'refusal') {
      const category = message.stop_details?.category ?? 'unspecified';
      throw new StageError('llm_refused', `The model declined this document (category: ${category})`, false, {
        prompt,
        response,
      });
    }
    if (message.stop_reason === 'max_tokens') {
      throw new StageError('llm_truncated', `The response hit max_tokens (${LLM_MAX_TOKENS})`, false, { prompt, response });
    }

    const text = message.content.find((block) => block.type === 'text')?.text ?? '';
    let candidates: LlmCandidate[];
    try {
      candidates = this.prompts.parseOutput(text, request.fields);
    } catch (err) {
      if (err instanceof StageError) throw new StageError(err.code, err.message, false, { prompt, response });
      throw err;
    }

    return {
      prompt,
      response,
      meta: {
        provider: 'anthropic',
        model: message.model,
        effort: LLM_EFFORT,
        usage: message.usage,
        latency_ms: Date.now() - startedAt,
      },
      candidates,
    };
  }

  private classifyError(err: unknown, prompt: Record<string, unknown>): StageError {
    if (err instanceof Anthropic.APIConnectionError) {
      return new StageError('llm_unavailable', `Could not reach the Anthropic API: ${err.message}`, true, { prompt });
    }
    if (err instanceof Anthropic.APIError) {
      const status = err.status ?? 0;
      const transient = status === 408 || status === 409 || status === 429 || status >= 500;
      return new StageError(
        transient ? 'llm_unavailable' : 'llm_request_rejected',
        `Anthropic API ${status}: ${err.message}`,
        transient,
        { prompt },
      );
    }
    return new StageError('llm_error', (err as Error)?.message ?? String(err), true, { prompt });
  }
}
