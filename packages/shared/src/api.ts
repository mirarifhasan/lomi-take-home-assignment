import type { DocumentType, FieldType, FieldValue } from './fields.js';
import type { AttemptStage } from './queues.js';
import type { ChangeKind, GapReason, ReviewAction, ReviewSourceType, ReviewStatus } from './values.js';

/**
 * Public API response shapes (the `data` of the envelope), shared by the API and the web UI.
 * Current version = latest uploaded. Active version = latest extracted (shown and reviewable).
 */

export type VersionStatus = 'queued' | 'extracting' | 'extracted' | 'failed' | 'superseded';

export interface AttemptErrorView {
  code: string;
  message: string;
  retryable: boolean;
}

export interface CurrentVersionView {
  version_no: number;
  status: VersionStatus;
  /** Stage of the latest attempt (parse | llm), null before the first attempt. */
  stage: AttemptStage | null;
  attempts: number;
  /** Latest attempt's error, if any. */
  error: AttemptErrorView | null;
}

export interface ReviewCounts {
  total: number;
  pending: number;
  approved: number;
  corrected: number;
  carried_over: number;
  gaps: number;
}

export interface DocumentSummary {
  id: string;
  type: DocumentType;
  title: string;
  current_version: CurrentVersionView;
  active_version_no: number | null;
  /** Counts for the active version (zeros when nothing is extracted yet). */
  progress: ReviewCounts;
  updated_at: string;
}

export interface VersionSummary {
  version_no: number;
  status: VersionStatus;
  original_name: string;
  created_at: string;
}

export interface ReviewView {
  id: string;
  action: ReviewAction;
  corrected_value: FieldValue | null;
  note: string | null;
  source_type: ReviewSourceType;
  /** carry_over: the root human review it was copied from. human: null (no users yet). */
  source_id: string | null;
  created_at: string;
}

export interface EvidenceView {
  /** Our slice of parsed.txt (never the model's string). */
  text: string;
  start: number;
  end: number;
}

export interface PreviousValueView {
  version_no: number;
  effective_value: FieldValue | null;
  evidence: string | null;
  review: Pick<ReviewView, 'action' | 'created_at'> | null;
}

export interface ValueView {
  id: string;
  field_key: string;
  field_type: FieldType;
  label: string;
  review_status: ReviewStatus;
  /** The model's value; null for a gap. Never overwritten by a correction. */
  field_value: FieldValue | null;
  gap: { reason: GapReason; detail: string | null } | null;
  evidence: EvidenceView | null;
  review: ReviewView | null;
  /** corrected_value when the current review is a correction, else field_value. */
  effective_value: FieldValue | null;
  change: { kind: ChangeKind; previous: PreviousValueView | null };
}

export interface DocumentDetail {
  id: string;
  type: DocumentType;
  title: string;
  current_version: CurrentVersionView;
  active_version_no: number | null;
  versions: VersionSummary[];
  /** Values of the active version (empty until one is extracted). */
  values: ValueView[];
}

export interface VersionDetail {
  document_id: string;
  version_no: number;
  status: VersionStatus;
  original_name: string;
  created_at: string;
  /** parsed.txt; evidence offsets point into it. null until the parse stage finished. */
  text: string | null;
  values: ValueView[];
}

export interface ProgressView extends ReviewCounts {
  document_id: string;
  /** The active version, or null when nothing is extracted yet. */
  version_no: number | null;
  version_status: VersionStatus;
}

export interface UploadResult {
  document_id: string;
  version_no: number;
  version_status: VersionStatus;
  /** true when the file is byte-identical to the current version: nothing new was created. */
  duplicate: boolean;
}

export interface AttemptView {
  id: string;
  version_no: number;
  stage: AttemptStage;
  status: string;
  error: AttemptErrorView | null;
  meta: Record<string, unknown>;
  prompt: Record<string, unknown> | null;
  response: Record<string, unknown> | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface ReviewHistoryEntry extends ReviewView {
  version_no: number;
  value_id: string;
}

export interface DocumentTypeView {
  type: DocumentType;
  fields: { key: string; type: FieldType; label: string; description: string }[];
}

/** POST /values/:id/review body. */
export interface ReviewValueBody {
  action: ReviewAction;
  /** Required for `correct` (also fills a gap); must be absent for `approve`. */
  value?: FieldValue;
  note?: string;
  /** The value's current review id as the client last saw it (null if none): optimistic concurrency. */
  expected_review_id: string | null;
}

export interface RetryResult {
  document_id: string;
  version_no: number;
  version_status: VersionStatus;
  /** The stage the retry starts at: llm when the version's text is already parsed. */
  stage: AttemptStage;
}
