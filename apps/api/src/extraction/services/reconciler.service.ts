import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { HEALTHY_JOB_STATES, LIVE_VERSION_STATUSES } from '../constants/extraction.constants.js';
import type { ReconcileReport } from '../types/extraction.types.js';
import { AttemptsService } from './attempts.service.js';
import { DispatcherService } from './dispatcher.service.js';

/**
 * Keeps Redis consistent with Postgres. Postgres says what SHOULD be in flight; BullMQ says what
 * IS. For every version still queued/extracting, look at its latest attempt's job:
 *
 *   job waiting/active/delayed           -> healthy, nothing to do
 *   job missing, attempt queued          -> re-add under the same jobId (enqueue was lost)
 *   job missing, attempt running         -> abandon, dispatch a fresh attempt (Redis lost it)
 *   job failed, no final /fail arrived   -> mark the version failed (visible, retryable)
 *
 * Worker crashes are BullMQ's job (lock expiry -> stalled -> re-delivered). This covers what
 * BullMQ can't know about: FLUSHALL, a lost enqueue, a lost final callback. Runs on boot (so the
 * seed's queued rows get dispatched) and every RECONCILE_INTERVAL_MS. Safe to run concurrently:
 * every repair re-checks the attempt under the document lock.
 */
@Injectable()
export class ReconcilerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ReconcilerService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly attempts: AttemptsService,
    private readonly dispatcher: DispatcherService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly scheduler: SchedulerRegistry,
  ) {}

  onApplicationBootstrap(): void {
    const intervalMs = this.config.get('RECONCILE_INTERVAL_MS', { infer: true });
    if (intervalMs <= 0) return; // disabled (tests drive reconcileOnce() directly)
    void this.tick();
    this.scheduler.addInterval('reconciler', setInterval(() => void this.tick(), intervalMs));
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const report = await this.reconcileOnce();
      if (report.requeued || report.retried || report.failed) this.logger.log(`reconciled: ${JSON.stringify(report)}`);
    } catch (err) {
      // e.g. Redis or Postgres down: try again next tick.
      this.logger.warn(`reconcile skipped: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async reconcileOnce(): Promise<ReconcileReport> {
    const report: ReconcileReport = { checked: 0, healthy: 0, requeued: 0, retried: 0, failed: 0 };
    const versions = await this.prisma.documentVersion.findMany({
      where: { status: { in: LIVE_VERSION_STATUSES }, deleted_at: null },
      include: { attempts: { orderBy: { created_at: 'desc' }, take: 1 } },
    });

    for (const version of versions) {
      report.checked++;
      const attempt = version.attempts[0];
      if (!attempt) {
        await this.attempts.createAndDispatch(version.id);
        report.requeued++;
        continue;
      }

      const { state, failedReason } = await this.dispatcher.jobState(attempt);
      if (HEALTHY_JOB_STATES.has(state)) {
        report.healthy++;
      } else if (state === 'failed') {
        if (await this.attempts.markJobFailed(attempt.id, failedReason)) report.failed++;
      } else if (attempt.status === 'queued') {
        // missing / unknown / completed-without-outcome: deliver it (same jobId => idempotent).
        if (await this.dispatcher.dispatch(attempt.id)) report.requeued++;
      } else if (attempt.status === 'running') {
        const outcome = await this.attempts.abandonAndRetry(attempt.id);
        if (outcome === 'retried') report.retried++;
        if (outcome === 'failed') report.failed++;
      }
    }
    return report;
  }
}
