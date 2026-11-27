import { CandidateStatus, type FieldValue, GapReason, type LlmCandidate } from '@lomi/shared';
import { fieldValueErrors } from '@lomi/shared/dto';
import type { FieldSpec, ValidatedField } from './domain.types.js';
import { isGrounded } from './grounding.js';
import { type NormalizedText, normalizeForMatch } from './normalized-text.js';

/** Quotes shorter than this (after normalization) can't meaningfully prove anything. */
export const MIN_EVIDENCE_CHARS = 3;

const preview = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max)}…` : s);

/**
 * Turns the LLM's candidates into values or gaps. Every expected field yields exactly one result;
 * unknown fields from the model are ignored; a field never becomes a guess.
 *
 * Order of checks (first failure wins):
 *   missing -> model_omitted · not_found -> not_found · bad shape -> invalid_format
 *   quote not verbatim in THIS version's text -> evidence_not_verbatim
 *   quote doesn't support the value -> value_not_in_evidence
 */
export function validateCandidates(
  fields: readonly FieldSpec[],
  candidates: readonly LlmCandidate[],
  text: NormalizedText,
): ValidatedField[] {
  return fields.map((field): ValidatedField => {
    const gap = (reason: Extract<ValidatedField, { kind: 'gap' }>['reason'], detail: string): ValidatedField => ({
      kind: 'gap',
      field_key: field.key,
      field_type: field.type,
      reason,
      detail,
    });

    const candidate = candidates.find((c) => c.field === field.key);
    if (!candidate) return gap(GapReason.model_omitted, 'The model returned no entry for this field.');
    if (candidate.status === CandidateStatus.not_found) {
      return gap(GapReason.not_found, candidate.reason?.trim() || 'The document does not state this field.');
    }

    const shapeErrors = fieldValueErrors(field.type, candidate.value);
    if (shapeErrors.length) return gap(GapReason.invalid_format, `Extracted value ${shapeErrors.join('; ')}.`);

    const quote = candidate.evidence ?? '';
    if (normalizeForMatch(quote).length < MIN_EVIDENCE_CHARS) {
      return gap(GapReason.evidence_not_verbatim, 'The model gave no usable evidence quote.');
    }

    const [span] = text.findAll(quote);
    if (!span) {
      return gap(GapReason.evidence_not_verbatim, `Quoted evidence was not found verbatim in the document: "${preview(quote)}".`);
    }

    const evidenceText = text.slice(span);
    if (!isGrounded(field.type, candidate.value, evidenceText)) {
      return gap(
        GapReason.value_not_in_evidence,
        `Value ${JSON.stringify(candidate.value)} is not supported by the quoted evidence "${preview(evidenceText)}".`,
      );
    }

    return {
      kind: 'value',
      field_key: field.key,
      field_type: field.type,
      value: candidate.value as FieldValue,
      evidence: { ...span, text: evidenceText },
    };
  });
}
