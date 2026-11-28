import { Injectable } from '@nestjs/common';
import {
  type DocumentType,
  FIELD_REGISTRY,
  type FieldType,
  type FieldValue,
  type ReviewCounts,
  type ReviewView,
  type ValueView,
} from '@lomi/shared';
import type { Review } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { VALUE_VIEW_INCLUDE } from '../constants/values.constants.js';
import type { ValueRow } from '../types/values.types.js';

/** Reads extracted values and shapes them for the API (labels, effective value, change, history). */
@Injectable()
export class ValueViewService {
  constructor(private readonly prisma: PrismaService) {}

  /** Values of one version, in the registry's field order. */
  async forVersion(versionId: string, documentType: DocumentType): Promise<ValueView[]> {
    const rows = await this.prisma.extractedValue.findMany({
      where: { version_id: versionId },
      include: VALUE_VIEW_INCLUDE,
    });
    const order = FIELD_REGISTRY[documentType].map((f) => f.key);
    return rows
      .sort((a, b) => order.indexOf(a.field_key) - order.indexOf(b.field_key))
      .map((row) => this.toView(row, documentType));
  }

  async one(valueId: string, documentType: DocumentType): Promise<ValueView> {
    const row = await this.prisma.extractedValue.findUniqueOrThrow({ where: { id: valueId }, include: VALUE_VIEW_INCLUDE });
    return this.toView(row, documentType);
  }

  /** Review counts per version (for lists and progress), one query for any number of versions. */
  async countsByVersion(versionIds: string[]): Promise<Map<string, ReviewCounts>> {
    const counts = new Map<string, ReviewCounts>();
    if (!versionIds.length) return counts;
    const [byStatus, gaps] = await Promise.all([
      this.prisma.extractedValue.groupBy({ by: ['version_id', 'review_status'], where: { version_id: { in: versionIds } }, _count: true }),
      this.prisma.extractedValue.groupBy({ by: ['version_id'], where: { version_id: { in: versionIds }, gap_reason: { not: null } }, _count: true }),
    ]);
    for (const row of byStatus) {
      const entry = counts.get(row.version_id) ?? this.emptyCounts();
      entry[row.review_status] = row._count;
      entry.total += row._count;
      counts.set(row.version_id, entry);
    }
    for (const row of gaps) {
      const entry = counts.get(row.version_id);
      if (entry) entry.gaps = row._count;
    }
    return counts;
  }

  emptyCounts(): ReviewCounts {
    return { total: 0, pending: 0, approved: 0, corrected: 0, carried_over: 0, gaps: 0 };
  }

  toReview(review: Review): ReviewView {
    return {
      id: review.id,
      action: review.action,
      corrected_value: review.corrected_value as FieldValue | null,
      note: review.note,
      source_type: review.review_source_type,
      source_id: review.review_source_id,
      created_at: review.created_at.toISOString(),
    };
  }

  private toView(row: ValueRow, documentType: DocumentType): ValueView {
    const previous = row.previous_value;
    return {
      id: row.id,
      field_key: row.field_key,
      field_type: row.field_type as FieldType,
      label: FIELD_REGISTRY[documentType].find((f) => f.key === row.field_key)?.label ?? row.field_key,
      review_status: row.review_status,
      field_value: row.field_value as FieldValue | null,
      gap: row.gap_reason ? { reason: row.gap_reason, detail: row.gap_detail } : null,
      evidence:
        row.evidence_text !== null && row.evidence_start !== null && row.evidence_end !== null
          ? { text: row.evidence_text, start: row.evidence_start, end: row.evidence_end }
          : null,
      review: row.current_review ? this.toReview(row.current_review) : null,
      effective_value: this.effectiveValue(row.field_value, row.current_review),
      change: {
        kind: row.change_kind,
        previous: previous && {
          version_no: previous.version.version_no,
          effective_value: this.effectiveValue(previous.field_value, previous.current_review),
          evidence: previous.evidence_text,
          review: previous.current_review && {
            action: previous.current_review.action,
            created_at: previous.current_review.created_at.toISOString(),
          },
        },
      },
    };
  }

  /** A correction annotates the model's value; it never overwrites it. */
  private effectiveValue(fieldValue: unknown, review: Review | null): FieldValue | null {
    if (review?.action === 'correct') return review.corrected_value as FieldValue | null;
    return fieldValue as FieldValue | null;
  }
}
