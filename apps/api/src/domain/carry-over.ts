import { ChangeKind, ReviewSourceType } from '@lomi/shared';
import type { BaselineValue, CarryOverDecision, ValidatedField } from './domain.types.js';
import { type NormalizedText, overlaps } from './normalized-text.js';
import { sameFieldValue } from './value-equality.js';

/**
 * Decides, per field of a newly extracted version, whether the previous version's review
 * carries over. "Unchanged" means the reviewed passage is still in the new document AND the new
 * extraction is about that same fact:
 *
 *   no baseline / field new           -> initial | added           (pending)
 *   previous or new is a gap          -> changed | unchanged        (pending; nothing to compare)
 *   previous quote not in new text    -> changed                    (pending, previous shown)
 *   previous quote overlaps new quote -> unchanged                  (carry the review)
 *   else same normalized value        -> unchanged                  (carry the review)
 *   else                              -> changed                    (pending, previous shown)
 *
 * Position-independent: it searches for the old passage instead of comparing offsets, so text
 * shifting around (a new header, an inserted paragraph) doesn't matter. Every uncertain branch
 * falls back to pending — a needless re-review is cheap, a wrong carry-over is a bug.
 */
export function decideCarryOver(input: {
  newText: NormalizedText;
  validated: readonly ValidatedField[];
  /** null when there is no earlier extracted version. */
  baseline: readonly BaselineValue[] | null;
}): CarryOverDecision[] {
  const { newText, validated, baseline } = input;

  return validated.map((next): CarryOverDecision => {
    const decision = (change_kind: CarryOverDecision['change_kind'], previous: BaselineValue | null, carry = false) => ({
      field_key: next.field_key,
      change_kind,
      previous_value_id: previous?.id ?? null,
      carry:
        carry && previous?.review
          ? {
              action: previous.review.action,
              corrected_value: previous.review.corrected_value,
              note: previous.review.note,
              root_review_id:
                previous.review.source_type === ReviewSourceType.carry_over && previous.review.source_id
                  ? previous.review.source_id
                  : previous.review.id,
            }
          : null,
    });

    if (!baseline) return decision(ChangeKind.initial, null);
    const previous = baseline.find((p) => p.field_key === next.field_key);
    if (!previous) return decision(ChangeKind.added, null);

    // A gap on either side has no passage to compare. Conservative: re-review.
    if (previous.field_value === null || previous.evidence_text === null || next.kind === 'gap') {
      const bothGaps = previous.field_value === null && next.kind === 'gap';
      return decision(bothGaps ? ChangeKind.unchanged : ChangeKind.changed, previous);
    }

    const previousPassages = newText.findAll(previous.evidence_text);
    if (previousPassages.length === 0) return decision(ChangeKind.changed, previous);

    const samePassage = previousPassages.some((span) => overlaps(span, next.evidence));
    const sameValue = sameFieldValue(next.field_type, previous.field_value, next.value);
    if (samePassage || sameValue) return decision(ChangeKind.unchanged, previous, true);

    return decision(ChangeKind.changed, previous);
  });
}
