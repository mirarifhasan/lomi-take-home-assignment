import { Injectable, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { StageError, StaleAttemptError } from '../../common/errors/stage.errors.js';
import { InternalApiClient } from '../../common/http-clients/internal-api/internal-api.client.js';

/**
 * The lifecycle every stage shares:
 *
 *   POST /start -> work (ends with its /complete callback)
 *   409 at any point            -> stop quietly; the job completes, nothing is retried
 *   retryable failure, tries left -> /fail {final:false}, rethrow -> BullMQ retries this stage
 *   permanent failure or last try -> /fail {final:true}, UnrecoverableError -> version `failed`
 *
 * A job only completes after the API acknowledged /complete or a final /fail. If even /fail
 * can't be delivered, the job fails in BullMQ and the API's reconciler makes it visible.
 */
@Injectable()
export class AttemptRunnerService {
  private readonly logger = new Logger(AttemptRunnerService.name);

  constructor(private readonly api: InternalApiClient) {}

  async run(job: Job, attemptId: string, work: () => Promise<void>): Promise<void> {
    const attempt = job.attemptsMade + 1; // attemptsMade = failed tries so far
    try {
      await this.api.start(attemptId, attempt);
      await work();
    } catch (err) {
      if (err instanceof StaleAttemptError) {
        this.logger.log(`attempt ${attemptId} is no longer current, stopping (${err.message})`);
        return;
      }
      const failure = this.classify(err);
      const final = !failure.retryable || attempt >= (job.opts.attempts ?? 1);
      await this.reportFailure(attemptId, failure, final);
      if (final) throw new UnrecoverableError(`${failure.code}: ${failure.message}`);
      throw failure;
    }
  }

  private classify(err: unknown): StageError {
    if (err instanceof StageError) return err;
    // Anything unclassified is a bug or an environment problem; let BullMQ retry it once more.
    return new StageError('unexpected_error', (err as Error)?.message ?? String(err), true);
  }

  private async reportFailure(attemptId: string, failure: StageError, final: boolean): Promise<void> {
    try {
      await this.api.fail(attemptId, {
        error: { code: failure.code, message: failure.message },
        retryable: failure.retryable,
        final,
        ...failure.extra,
      });
    } catch (err) {
      if (err instanceof StaleAttemptError) return; // superseded meanwhile: nothing to report
      // The API is unreachable: the BullMQ failure below is still recorded by the reconciler.
      this.logger.error(`could not report failure of attempt ${attemptId}: ${(err as Error).message}`);
    }
  }
}
