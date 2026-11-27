import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AttemptStage,
  type CompleteLlmBody,
  type CompleteLlmResult,
  FIELD_REGISTRY,
  type FieldType,
  type FieldValue,
  ReviewSourceType,
  ReviewStatus,
} from '@lomi/shared';
import { type BaselineValue, NormalizedText, decideCarryOver, validateCandidates } from '../../domain/index.js';
import { type ExtractedValue, Prisma, type Review } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import type { VersionMeta } from '../types/extraction.types.js';
import { AttemptsService } from './attempts.service.js';

/**
 * The llm stage's completion: the one place extracted values are written.
 * One transaction, under the document lock:
 *   fence -> validate evidence against THIS version's text -> pick baseline -> carry-over
 *   -> insert values (+ carried reviews) -> version extracted, attempt succeeded.
 * The baseline is chosen here (not at dispatch), so reviews made while this version was
 * extracting are carried over too.
 */
@Injectable()
export class FinalizeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly attempts: AttemptsService,
  ) {}

  async completeLlm(attemptId: string, body: CompleteLlmBody): Promise<CompleteLlmResult> {
    const attempt = await this.prisma.extractionAttempt.findUnique({ where: { id: attemptId }, include: { version: true } });
    if (!attempt) throw new NotFoundException('Attempt not found');
    if (attempt.stage !== AttemptStage.llm) throw new BadRequestException('Not an llm attempt');
    const text = await this.loadText(attempt.version);

    return this.prisma.$transaction(async (tx) => {
      const locked = await this.attempts.lockAttempt(tx, attemptId);
      const { version } = locked;

      // Replay of a completion whose response was lost: nothing to do, report the outcome again.
      if (locked.status === 'succeeded') return { version_status: version.status };
      this.attempts.assertLive(locked);

      const fields = FIELD_REGISTRY[version.document.type];
      const validated = validateCandidates(fields, body.candidates, text);

      const baselineVersion = await tx.documentVersion.findFirst({
        where: { document_id: version.document_id, status: 'extracted', version_no: { lt: version.version_no } },
        orderBy: { version_no: 'desc' },
        include: { values: { include: { current_review: true } } },
      });
      const decisions = decideCarryOver({
        newText: text,
        validated,
        baseline: baselineVersion ? baselineVersion.values.map((v) => this.toBaseline(v)) : null,
      });

      for (const [i, field] of validated.entries()) {
        const decision = decisions[i]!;
        const value = await tx.extractedValue.create({
          data: {
            version_id: version.id,
            attempt_id: locked.id,
            field_key: field.field_key,
            field_type: field.field_type,
            ...(field.kind === 'value'
              ? {
                  field_value: this.toJson(field.value),
                  evidence_text: field.evidence.text,
                  evidence_start: field.evidence.start,
                  evidence_end: field.evidence.end,
                }
              : { field_value: Prisma.DbNull, gap_reason: field.reason, gap_detail: field.detail }),
            change_kind: decision.change_kind,
            previous_value_id: decision.previous_value_id,
            review_status: decision.carry ? ReviewStatus.carried_over : ReviewStatus.pending,
          },
        });
        if (decision.carry) {
          const review = await tx.review.create({
            data: {
              value_id: value.id,
              action: decision.carry.action,
              corrected_value: this.toJson(decision.carry.corrected_value),
              note: decision.carry.note,
              review_source_type: ReviewSourceType.carry_over,
              review_source_id: decision.carry.root_review_id,
            },
          });
          await tx.extractedValue.update({ where: { id: value.id }, data: { current_review_id: review.id } });
        }
      }

      await tx.documentVersion.update({ where: { id: version.id }, data: { status: 'extracted' } });
      await tx.extractionAttempt.update({
        where: { id: locked.id },
        data: {
          status: 'succeeded',
          finished_at: new Date(),
          error: Prisma.DbNull,
          prompt: body.prompt as Prisma.InputJsonObject,
          response: body.response as Prisma.InputJsonObject,
          meta: { ...(locked.meta as object), ...body.meta } as Prisma.InputJsonObject,
        },
      });
      return { version_status: 'extracted' };
    });
  }

  /** This version's frozen parsed text, verified against the recorded checkpoint. */
  private async loadText(version: { text_path: string | null; meta: Prisma.JsonValue }): Promise<NormalizedText> {
    const meta = version.meta as unknown as VersionMeta;
    if (!version.text_path || !meta.text) throw new ConflictException('This version has no parsed text yet');
    const raw = await this.storage.read(version.text_path);
    if (StorageService.sha256(raw) !== meta.text.sha256) {
      // The worker stops on 409; the reconciler then abandons/retries the attempt and, once the
      // per-stage budget is spent, the version becomes visibly `failed`.
      throw new ConflictException('parsed.txt no longer matches its recorded sha256');
    }
    return new NormalizedText(raw.toString('utf8'));
  }

  /** Gaps are SQL NULL (the DB rejects a JSON-literal null). */
  private toJson(value: FieldValue | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
    return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
  }

  private toBaseline(value: ExtractedValue & { current_review: Review | null }): BaselineValue {
    const review = value.current_review;
    return {
      id: value.id,
      field_key: value.field_key,
      field_type: value.field_type as FieldType,
      field_value: value.field_value as FieldValue | null,
      evidence_text: value.evidence_text,
      review: review && {
        id: review.id,
        action: review.action,
        corrected_value: review.corrected_value as FieldValue | null,
        note: review.note,
        source_type: review.review_source_type,
        source_id: review.review_source_id,
      },
    };
  }
}
