import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  AttemptStage,
  type CompleteParseBody,
  type CompleteParseResult,
  type FailAttemptBody,
  type StartAttemptBody,
  type StartAttemptResult,
} from '@lomi/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import {
  LIVE_ATTEMPT_STATUSES,
  LIVE_VERSION_STATUSES,
  MAX_DISPATCHES_PER_STAGE,
} from '../constants/extraction.constants.js';
import type { AttemptError, AttemptWithVersion, VersionMeta } from '../types/extraction.types.js';
import { DispatcherService } from './dispatcher.service.js';

/**
 * Attempt state machine (one row per stage dispatch; id = BullMQ jobId):
 *   queued -> running -> succeeded | failed        (worker callbacks)
 *   running -> abandoned                           (reconciler: job lost)
 *   queued|running -> cancelled                    (a newer version superseded it)
 * Every transition runs in a transaction holding the document lock and re-checks the fence.
 */
@Injectable()
export class AttemptsService {
  private readonly logger = new Logger(AttemptsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly dispatcher: DispatcherService,
  ) {}

  // ---- the fence (also used by FinalizeService) ---------------------------------------------

  /** Loads an attempt + version + document with the document row locked (the fence must be read under the lock). */
  async lockAttempt(tx: Prisma.TransactionClient, attemptId: string): Promise<AttemptWithVersion> {
    const ref = await tx.extractionAttempt.findUnique({ where: { id: attemptId }, select: { document_id: true } });
    if (!ref) throw new NotFoundException('Attempt not found');
    await this.prisma.lockDocument(tx, ref.document_id);
    return tx.extractionAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      include: { version: { include: { document: true } } },
    });
  }

  isLive(attempt: AttemptWithVersion): boolean {
    return LIVE_ATTEMPT_STATUSES.includes(attempt.status) && LIVE_VERSION_STATUSES.includes(attempt.version.status);
  }

  /** A 409 tells the worker "this attempt is no longer current — stop, change nothing". */
  assertLive(attempt: AttemptWithVersion): void {
    if (!this.isLive(attempt)) {
      throw new ConflictException(
        `Attempt is no longer current (attempt ${attempt.status}, version ${attempt.version.status})`,
      );
    }
  }

  // ---- worker callbacks -------------------------------------------------------------------

  async start(attemptId: string, body: StartAttemptBody): Promise<StartAttemptResult> {
    await this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, attemptId);
      this.assertLive(attempt);
      await tx.extractionAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'running',
          started_at: attempt.started_at ?? new Date(),
          meta: { ...(attempt.meta as object), tries: body.try },
        },
      });
      await tx.documentVersion.update({ where: { id: attempt.version_id }, data: { status: 'extracting' } });
    });
    return { proceed: true };
  }

  /** Parse stage done: record the text checkpoint (frozen), then chain the llm stage. */
  async completeParse(attemptId: string, body: CompleteParseBody): Promise<CompleteParseResult> {
    const attempt = await this.prisma.extractionAttempt.findUnique({ where: { id: attemptId }, include: { version: true } });
    if (!attempt) throw new NotFoundException('Attempt not found');
    if (attempt.stage !== AttemptStage.parse) throw new BadRequestException('Not a parse attempt');

    // Trust, but verify: the file the worker wrote must be the one it reports.
    const textPath = StorageService.textPath(attempt.version.document_id, attempt.version.version_no);
    const onDisk = (await this.storage.exists(textPath)) ? StorageService.sha256(await this.storage.read(textPath)) : null;
    if (onDisk !== body.text.sha256) {
      throw new ConflictException('parsed.txt is missing or does not match the reported sha256');
    }

    const next = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockAttempt(tx, attemptId);
      if (locked.status === 'succeeded') {
        // Replay (response to the first call was lost): return the llm attempt it created.
        const created = await tx.extractionAttempt.findFirst({
          where: { version_id: locked.version_id, stage: AttemptStage.llm },
          orderBy: { created_at: 'desc' },
        });
        if (created) return { id: created.id, replay: true };
      }
      this.assertLive(locked);

      const meta = locked.version.meta as unknown as VersionMeta;
      if (meta.text && meta.text.sha256 !== body.text.sha256) {
        throw new ConflictException('This version already has parsed text with a different sha256 (text is frozen)');
      }
      await tx.documentVersion.update({
        where: { id: locked.version_id },
        data: { text_path: textPath, meta: { ...meta, text: body.text } as unknown as Prisma.InputJsonObject },
      });
      await tx.extractionAttempt.update({
        where: { id: locked.id },
        data: { status: 'succeeded', finished_at: new Date(), error: Prisma.DbNull },
      });
      const created = await tx.extractionAttempt.create({
        data: { document_id: locked.document_id, version_id: locked.version_id, stage: AttemptStage.llm },
      });
      return { id: created.id, replay: false };
    });

    // After commit, never inside the transaction: a rollback must not leave a job behind.
    if (!next.replay) await this.dispatcher.dispatch(next.id);
    return { next_attempt_id: next.id };
  }

  async fail(attemptId: string, body: FailAttemptBody): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, attemptId);
      this.assertLive(attempt);
      const error: AttemptError = body.error;
      await tx.extractionAttempt.update({
        where: { id: attempt.id },
        data: {
          error: { ...error, retryable: body.retryable },
          ...(body.prompt ? { prompt: body.prompt as Prisma.InputJsonObject } : {}),
          ...(body.response ? { response: body.response as Prisma.InputJsonObject } : {}),
          ...(body.final ? { status: 'failed', finished_at: new Date() } : {}),
        },
      });
      if (body.final) {
        await tx.documentVersion.update({ where: { id: attempt.version_id }, data: { status: 'failed' } });
      }
    });
  }

  // ---- reconciler / retry -----------------------------------------------------------------

  /** New attempt at the stage the version's data allows (text checkpoint => llm), then dispatch. */
  async createAndDispatch(versionId: string): Promise<string> {
    const version = await this.prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId } });
    const attempt = await this.prisma.extractionAttempt.create({
      data: {
        document_id: version.document_id,
        version_id: version.id,
        stage: version.text_path ? AttemptStage.llm : AttemptStage.parse,
      },
    });
    await this.dispatcher.dispatch(attempt.id);
    return attempt.id;
  }

  /**
   * The job of a running attempt vanished (Redis flushed/lost). Abandon it and dispatch a fresh
   * attempt of the same stage — or fail the version once the per-stage budget is spent.
   * Returns what happened; a no-op if the attempt moved on meanwhile (race with a callback).
   */
  async abandonAndRetry(attemptId: string): Promise<'retried' | 'failed' | 'noop'> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, attemptId);
      if (attempt.status !== 'running' || !this.isLive(attempt)) return { kind: 'noop' as const };

      await tx.extractionAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'abandoned',
          finished_at: new Date(),
          error: { code: 'job_lost', message: 'The queue job disappeared while running (Redis flushed or lost).', retryable: true },
        },
      });
      const retriedAt = (attempt.version.meta as unknown as VersionMeta).retried_at;
      const dispatched = await tx.extractionAttempt.count({
        where: {
          version_id: attempt.version_id,
          stage: attempt.stage,
          ...(retriedAt ? { created_at: { gte: new Date(retriedAt) } } : {}),
        },
      });
      if (dispatched >= MAX_DISPATCHES_PER_STAGE) {
        await tx.documentVersion.update({ where: { id: attempt.version_id }, data: { status: 'failed' } });
        return { kind: 'failed' as const };
      }
      const next = await tx.extractionAttempt.create({
        data: { document_id: attempt.document_id, version_id: attempt.version_id, stage: attempt.stage },
      });
      return { kind: 'retried' as const, nextId: next.id };
    });

    if (outcome.kind === 'retried') await this.dispatcher.dispatch(outcome.nextId);
    return outcome.kind;
  }

  /** BullMQ gave up on a job but the final /fail callback never arrived. Make the failure visible. */
  async markJobFailed(attemptId: string, reason: string | undefined): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, attemptId);
      if (!this.isLive(attempt)) return false;
      await tx.extractionAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'failed',
          finished_at: new Date(),
          error: { code: 'job_failed', message: reason ?? 'The queue job failed without reporting back.', retryable: true },
        },
      });
      await tx.documentVersion.update({ where: { id: attempt.version_id }, data: { status: 'failed' } });
      this.logger.warn(`attempt ${attempt.id} failed in the queue without a callback: ${reason ?? 'no reason'}`);
      return true;
    });
  }
}
