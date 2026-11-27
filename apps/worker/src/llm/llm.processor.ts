import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QUEUES } from '@lomi/shared';
import { LlmJobDto } from '@lomi/shared/dto';
import { type Job, UnrecoverableError } from 'bullmq';
import { jobPayload } from '../common/job-payload.js';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * llm stage: parsed.txt -> Claude (structured output) -> candidates -> POST .../complete.
 * Never touches the PDF, so an LLM retry can never re-parse.
 */
@Processor(QUEUES.llm, {
  lockDuration: 30_000, // auto-renewed while processing; expiry => stalled => re-delivered
  limiter: { max: 10, duration: 10_000 }, // provider-friendly pacing; excess jobs wait in Redis
})
export class LlmProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(LlmProcessor.name);

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {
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
    // Implemented in M4.
    throw new UnrecoverableError(`llm processor not implemented yet (attempt ${payload.attempt_id})`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(`job ${job?.id} failed: ${err.message}`);
  }
}
