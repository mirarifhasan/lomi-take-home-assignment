import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { AttemptStage, FIELD_REGISTRY, type LlmJob, PROMPT_VERSION, type ParseJob, QUEUES } from '@lomi/shared';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { FAILED_JOB_RETENTION_SECONDS, STAGE_JOB_OPTIONS } from '../constants/extraction.constants.js';
import type { AttemptJobState, AttemptWithVersion, VersionMeta } from '../types/extraction.types.js';

/**
 * Postgres -> BullMQ. Builds a self-describing payload from an attempt row and enqueues it with
 * jobId = attempt id (so a double enqueue is a no-op). Best effort by design: if Redis is down the
 * attempt simply stays `queued` and the reconciler delivers it later — callers never fail on it.
 * Redis calls are bounded by the client's commandTimeout (see RedisService).
 */
@Injectable()
export class DispatcherService {
  private readonly logger = new Logger(DispatcherService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.parse) private readonly parseQueue: Queue,
    @InjectQueue(QUEUES.llm) private readonly llmQueue: Queue,
  ) {}

  queueFor(stage: AttemptStage): Queue {
    return stage === AttemptStage.parse ? this.parseQueue : this.llmQueue;
  }

  /** Returns true if the job was (or already is) in Redis. Never throws. */
  async dispatch(attemptId: string): Promise<boolean> {
    try {
      const attempt = await this.prisma.extractionAttempt.findUniqueOrThrow({
        where: { id: attemptId },
        include: { version: { include: { document: true } } },
      });
      await this.queueFor(attempt.stage).add(attempt.stage, this.buildPayload(attempt), {
        jobId: attempt.id,
        ...STAGE_JOB_OPTIONS[attempt.stage],
        removeOnComplete: true, // outcomes live in Postgres, not Redis
        removeOnFail: { age: FAILED_JOB_RETENTION_SECONDS },
      });
      return true;
    } catch (err) {
      this.logger.warn(`dispatch of attempt ${attemptId} deferred to the reconciler: ${(err as Error).message}`);
      return false;
    }
  }

  /** BullMQ's view of an attempt's job. Throws if Redis is unreachable. */
  async jobState(attempt: { id: string; stage: AttemptStage }): Promise<AttemptJobState> {
    const job = await this.queueFor(attempt.stage).getJob(attempt.id);
    if (!job) return { state: 'missing' };
    return { state: await job.getState(), failedReason: job.failedReason };
  }

  private buildPayload(attempt: AttemptWithVersion): ParseJob | LlmJob {
    const { version } = attempt;
    const meta = version.meta as unknown as VersionMeta;
    const base = { attempt_id: attempt.id, document_id: version.document_id, version_id: version.id };

    if (attempt.stage === AttemptStage.parse) {
      return {
        ...base,
        file: { path: version.file_path, sha256: meta.file.sha256 },
        text_path: StorageService.textPath(version.document_id, version.version_no),
      };
    }
    return {
      ...base,
      document_type: version.document.type,
      text: { path: version.text_path!, sha256: meta.text!.sha256 },
      fields: FIELD_REGISTRY[version.document.type].map(({ key, type, description }) => ({ key, type, description })),
      prompt_version: PROMPT_VERSION,
    };
  }
}
