import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QUEUES } from '@lomi/shared';
import { ParseJobDto } from '@lomi/shared/dto';
import { type Job, UnrecoverableError } from 'bullmq';
import { jobPayload } from '../common/job-payload.js';
import type { EnvironmentVariables } from '../config/env.validation.js';

/**
 * parse stage: original.pdf -> parsed.txt (atomic write) -> POST /internal/attempts/:id/complete.
 * Retry policy (attempts/backoff) is set by the API at enqueue time; this class owns consumption.
 */
@Processor(QUEUES.parse, { lockDuration: 30_000 })
export class ParseProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(ParseProcessor.name);

  constructor(private readonly config: ConfigService<EnvironmentVariables, true>) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.get('PARSE_CONCURRENCY', { infer: true });
    this.logger.log(`consuming "${QUEUES.parse}" (concurrency ${this.worker.concurrency})`);
  }

  async process(job: Job): Promise<void> {
    const payload = jobPayload(ParseJobDto, job);
    // Implemented in M4. Fail loudly rather than complete a job the API never acknowledged.
    throw new UnrecoverableError(`parse processor not implemented yet (attempt ${payload.attempt_id})`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(`job ${job?.id} failed: ${err.message}`);
  }
}
