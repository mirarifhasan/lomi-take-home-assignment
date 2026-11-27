import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type LlmJob, QUEUES } from '@lomi/shared';
import { LlmJobDto } from '@lomi/shared/dto';
import type { Job } from 'bullmq';
import { AttemptRunnerService } from '../../attempts/services/attempt-runner.service.js';
import { StageError } from '../../common/errors/stage.errors.js';
import { InternalApiClient } from '../../common/http-clients/internal-api/internal-api.client.js';
import { jobPayload } from '../../common/job-payload.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { StorageService } from '../../storage/storage.service.js';
import { EXTRACTOR } from '../constants/llm.constants.js';
import type { Extractor } from '../types/llm.types.js';

/**
 * llm stage: parsed.txt -> extractor (Claude, structured output) -> POST .../complete/llm.
 * Never touches the PDF, so an LLM retry can never re-parse. The worker does not judge
 * evidence; the API validates every candidate against this version's text when it finalizes.
 */
@Processor(QUEUES.llm, {
  lockDuration: 30_000, // auto-renewed while processing; expiry => stalled => re-delivered
  limiter: { max: 10, duration: 10_000 }, // provider-friendly pacing; excess jobs wait in Redis
})
export class LlmProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(LlmProcessor.name);

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly runner: AttemptRunnerService,
    private readonly api: InternalApiClient,
    private readonly storage: StorageService,
    @Inject(EXTRACTOR) private readonly extractor: Extractor,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.get('LLM_CONCURRENCY', { infer: true });
    const provider = this.config.get('LLM_PROVIDER', { infer: true });
    const model = this.config.get('LLM_MODEL', { infer: true });
    this.logger.log(`consuming "${QUEUES.llm}" (concurrency ${this.worker.concurrency}, ${provider}/${model})`);
  }

  async process(job: Job): Promise<void> {
    const payload = jobPayload(LlmJobDto, job);
    await this.runner.run(job, payload.attempt_id, () => this.extract(payload));
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(`job ${job?.id} failed: ${err.message}`);
  }

  private async extract(payload: LlmJob): Promise<void> {
    const text = await this.readText(payload);
    const result = await this.extractor.extract({
      document_type: payload.document_type,
      fields: payload.fields,
      text,
      prompt_version: payload.prompt_version,
    });
    await this.api.completeLlm(payload.attempt_id, result);
  }

  private async readText(payload: LlmJob): Promise<string> {
    const raw = await this.storage.read(payload.text.path).catch((err: Error) => {
      throw new StageError('text_missing', `parsed.txt could not be read: ${err.message}`, false);
    });
    if (StorageService.sha256(raw) !== payload.text.sha256) {
      throw new StageError('text_corrupted', 'parsed.txt does not match its recorded sha256', false);
    }
    return raw.toString('utf8');
  }
}
