import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { FieldType, type FieldValue, type ReviewHistoryEntry, ReviewAction, ReviewSourceType, ReviewStatus, type ValueView } from '@lomi/shared';
import { fieldValueErrors } from '@lomi/shared/dto';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { HISTORY_NODE_SELECT, MAX_HISTORY_HOPS } from '../constants/values.constants.js';
import type { ReviewValueDto } from '../dto/review-value.dto.js';
import type { HistoryNode } from '../types/values.types.js';
import { ValueViewService } from './value-view.service.js';

/**
 * Human review: approve (also confirms a gap) or correct (also fills a gap). Reviews are
 * append-only; the value points at its current one. Runs under the document lock, the same
 * lock the finalize transaction takes, so a review made while a newer version is extracting
 * either lands before that finalize (and is carried over) or is refused — never lost.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly views: ValueViewService,
  ) {}

  async review(valueId: string, dto: ReviewValueDto): Promise<ValueView> {
    const documentType = await this.prisma.$transaction(async (tx) => {
      const ref = await tx.extractedValue.findUnique({ where: { id: valueId }, select: { version: { select: { document_id: true } } } });
      if (!ref) throw new NotFoundException('Value not found');
      await this.prisma.lockDocument(tx, ref.version.document_id);

      const value = await tx.extractedValue.findUniqueOrThrow({
        where: { id: valueId },
        include: { version: { include: { document: true } } },
      });
      const active = await tx.documentVersion.findFirst({
        where: { document_id: value.version.document_id, status: 'extracted' },
        orderBy: { version_no: 'desc' },
        select: { id: true },
      });
      if (active?.id !== value.version_id) {
        throw new ConflictException('Only values of the latest extracted version can be reviewed');
      }
      if (dto.expected_review_id !== value.current_review_id) {
        throw new ConflictException('This value was reviewed by someone else; refresh and try again');
      }

      const correctedValue = this.correctedValue(dto, value.field_type as FieldType);
      const review = await tx.review.create({
        data: {
          value_id: value.id,
          action: dto.action,
          corrected_value: correctedValue === null ? Prisma.DbNull : (correctedValue as Prisma.InputJsonValue),
          note: dto.note?.trim() || null,
          review_source_type: ReviewSourceType.human,
          review_source_id: null, // no users table yet
        },
      });
      await tx.extractedValue.update({
        where: { id: value.id },
        data: {
          current_review_id: review.id,
          review_status: dto.action === ReviewAction.correct ? ReviewStatus.corrected : ReviewStatus.approved,
        },
      });
      return value.version.document.type;
    });
    return this.views.one(valueId, documentType);
  }

  /** Every review of this field across versions (carried reviews included), newest first. */
  async history(valueId: string): Promise<ReviewHistoryEntry[]> {
    const entries: ReviewHistoryEntry[] = [];
    let nextId: string | null = valueId;
    for (let hops = 0; nextId && hops < MAX_HISTORY_HOPS; hops++) {
      const value: HistoryNode | null = await this.prisma.extractedValue.findUnique({
        where: { id: nextId },
        select: HISTORY_NODE_SELECT,
      });
      if (!value) {
        if (hops === 0) throw new NotFoundException('Value not found');
        break;
      }
      for (const review of value.reviews) {
        entries.push({ ...this.views.toReview(review), version_no: value.version.version_no, value_id: value.id });
      }
      nextId = value.previous_value_id;
    }
    return entries.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  /** null for approve; a validated, normalized value for correct. */
  private correctedValue(dto: ReviewValueDto, type: FieldType): FieldValue | null {
    if (dto.action === ReviewAction.approve) {
      if (dto.value !== undefined) throw new BadRequestException('value is only allowed with action "correct"');
      return null;
    }
    if (dto.value === undefined || dto.value === null) {
      throw new UnprocessableEntityException('value is required to correct a field');
    }
    const errors = fieldValueErrors(type, dto.value);
    if (errors.length) throw new UnprocessableEntityException(errors.map((e) => `The value ${e}`));
    if (type === FieldType.money) {
      const money = dto.value as { amount: string; currency?: string | null };
      return { amount: money.amount, currency: money.currency ?? null };
    }
    return dto.value;
  }
}
