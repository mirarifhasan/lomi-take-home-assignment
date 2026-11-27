// Review / extraction vocabularies shared by the API (stored as Postgres enums) and the web UI.
// Keep in sync with apps/api/prisma/schema.prisma (Prisma enum values are the same strings).
//
// Enum pattern: a const object + a same-named union type (the shape Prisma itself generates).
// Usage is enum-like — `GapReason.not_found`, `@IsEnum(GapReason)`, `Object.values(GapReason)` —
// but unlike a TS `enum` it is structural, so Prisma rows and JSON payloads type-check without casts.

export const GapReason = {
  /** The model says the document doesn't state it. */
  not_found: 'not_found',
  /** Quoted evidence is not in the parsed text (hallucination defense). */
  evidence_not_verbatim: 'evidence_not_verbatim',
  /** The quote exists but does not support the value. */
  value_not_in_evidence: 'value_not_in_evidence',
  /** The value doesn't match the field type's normalized shape. */
  invalid_format: 'invalid_format',
  /** The model returned nothing for this field. */
  model_omitted: 'model_omitted',
} as const;
export type GapReason = (typeof GapReason)[keyof typeof GapReason];

export const ChangeKind = {
  initial: 'initial',
  unchanged: 'unchanged',
  changed: 'changed',
  added: 'added',
} as const;
export type ChangeKind = (typeof ChangeKind)[keyof typeof ChangeKind];

export const ReviewStatus = {
  pending: 'pending',
  approved: 'approved',
  corrected: 'corrected',
  carried_over: 'carried_over',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];

export const ReviewAction = {
  approve: 'approve',
  correct: 'correct',
} as const;
export type ReviewAction = (typeof ReviewAction)[keyof typeof ReviewAction];

export const ReviewSourceType = {
  human: 'human',
  carry_over: 'carry_over',
} as const;
export type ReviewSourceType = (typeof ReviewSourceType)[keyof typeof ReviewSourceType];

export const CandidateStatus = {
  found: 'found',
  not_found: 'not_found',
} as const;
export type CandidateStatus = (typeof CandidateStatus)[keyof typeof CandidateStatus];

/** One field as returned by the LLM (worker → API). The API decides whether it becomes a value or a gap. */
export interface LlmCandidate {
  field: string;
  status: CandidateStatus;
  /** Normalized per field type (see FieldValue); untrusted until the API validates it. */
  value: unknown;
  /** Exact quote the model claims the value came from. */
  evidence: string | null;
  /** Why the field is not_found. */
  reason: string | null;
}
