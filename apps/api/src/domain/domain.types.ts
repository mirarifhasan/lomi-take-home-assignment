import type { ChangeKind, FieldType, FieldValue, GapReason, ReviewAction, ReviewSourceType } from '@lomi/shared';
import type { Span } from './normalized-text.js';

/** The minimum a field definition needs here (FieldDefinition and JobField both satisfy it). */
export interface FieldSpec {
  key: string;
  type: FieldType;
}

/** A field after evidence validation: a value backed by a verbatim quote, or a gap with a reason. */
export type ValidatedField =
  | {
      kind: 'value';
      field_key: string;
      field_type: FieldType;
      value: FieldValue;
      /** Canonical slice of the parsed text (not the LLM's string) + raw offsets. */
      evidence: Span & { text: string };
    }
  | {
      kind: 'gap';
      field_key: string;
      field_type: FieldType;
      reason: GapReason;
      detail: string;
    };

/** A value from the baseline version (the latest extracted one before the new version). */
export interface BaselineValue {
  id: string;
  field_key: string;
  field_type: FieldType;
  /** null => it was a gap. */
  field_value: FieldValue | null;
  evidence_text: string | null;
  review: BaselineReview | null;
}

export interface BaselineReview {
  id: string;
  action: ReviewAction;
  corrected_value: FieldValue | null;
  note: string | null;
  source_type: ReviewSourceType;
  /** For carry_over reviews: the root human review. */
  source_id: string | null;
}

export interface CarryOverDecision {
  field_key: string;
  change_kind: ChangeKind;
  previous_value_id: string | null;
  /** Set when the previous review carries over to the new value. */
  carry: {
    action: ReviewAction;
    corrected_value: FieldValue | null;
    note: string | null;
    /** Always the ROOT human review, so "originally reviewed in vN" is one hop away. */
    root_review_id: string;
  } | null;
}
