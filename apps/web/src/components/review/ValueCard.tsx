import type { FieldValue, ReviewValueBody, ValueView } from '@lomi/shared';
import { useState } from 'react';
import { ApiRequestError } from '../../api/client.js';
import { useReview } from '../../api/queries.js';
import { GAP_REASON_LABELS, formatValue, valueDetail } from '../../lib/format.js';
import { useToast } from '../Toast.js';
import { CorrectionForm } from './CorrectionForm.js';

interface Props {
  value: ValueView;
  documentId: string;
  /** Only the active version is reviewable; older versions are read-only history. */
  reviewable: boolean;
  selected: boolean;
  onSelect: () => void;
}

export function ValueCard({ value, documentId, reviewable, selected, onSelect }: Props) {
  const review = useReview(documentId);
  const toast = useToast();
  const [correcting, setCorrecting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const isGap = value.gap !== null;
  const previous = value.change.previous;

  const send = (body: Omit<ReviewValueBody, 'expected_review_id'>) => {
    setErrors([]);
    review.mutate(
      { valueId: value.id, body: { ...body, expected_review_id: value.review?.id ?? null } },
      {
        onSuccess: () => setCorrecting(false),
        onError: (err) => {
          if (!(err instanceof ApiRequestError)) return toast('Review failed.', 'error');
          if (err.status === 422 || err.status === 400) return setErrors(err.errors);
          // 409: someone else reviewed it, or a newer version became active. The data refetches.
          setCorrecting(false);
          toast(err.errors[0] ?? 'This value changed; refreshed.', 'error');
        },
      },
    );
  };

  return (
    <article className={`card ${selected ? 'active' : ''} ${isGap ? 'gap' : ''}`} onClick={onSelect}>
      <div className="card-head">
        <span className="label">{value.label}</span>
        <span className="type">{value.field_type}</span>
        <span className="spacer" />
        <StatusTags value={value} />
      </div>

      {isGap && value.review?.action !== 'correct' ? (
        <>
          <div className="value none">No value extracted</div>
          <div className="gap-reason">
            <b>{GAP_REASON_LABELS[value.gap!.reason] ?? value.gap!.reason}.</b> {value.gap!.detail}
          </div>
        </>
      ) : (
        <>
          <div className="value">
            {formatValue(value.field_type, value.effective_value)}
            {valueDetail(value.field_type, value.effective_value) && <span className="cur">{valueDetail(value.field_type, value.effective_value)}</span>}
          </div>
          {value.review?.action === 'correct' && (
            <div className="model-value">
              model said: <s>{value.field_value === null ? 'nothing (gap)' : formatValue(value.field_type, value.field_value)}</s>
            </div>
          )}
          {value.evidence && (
            <div className="quote">
              “<span className="mono">{value.evidence.text}</span>”
            </div>
          )}
        </>
      )}

      {value.change.kind === 'changed' && previous && (
        <div className="prev">
          was in v{previous.version_no}: <s>{formatValue(value.field_type, previous.effective_value)}</s>
          {previous.review ? <span className={`tag ${previous.review.action === 'correct' ? 'corrected' : 'approved'}`}>{previous.review.action === 'correct' ? 'corrected' : 'approved'}</span> : <span className="tag">unreviewed</span>}
        </div>
      )}
      {value.review?.note && <div className="review-note">“{value.review.note}”</div>}

      {reviewable && !correcting && (
        <div className="actions" onClick={(e) => e.stopPropagation()}>
          {value.review_status === 'pending' ? (
            <>
              <button className="btn ok small" disabled={review.isPending} onClick={() => send({ action: 'approve' })}>
                ✓ {isGap ? 'Confirm gap' : 'Approve'}
              </button>
              <button className="btn small" onClick={() => setCorrecting(true)}>
                {isGap ? 'Fill value…' : 'Correct…'}
              </button>
            </>
          ) : (
            <button className="btn ghost small" onClick={() => setCorrecting(true)}>
              Change review…
            </button>
          )}
        </div>
      )}

      {reviewable && correcting && (
        <div onClick={(e) => e.stopPropagation()}>
          <CorrectionForm
            type={value.field_type}
            initial={value.effective_value}
            pending={review.isPending}
            errors={errors}
            submitLabel={isGap && value.review === null ? 'Fill value' : 'Save correction'}
            onSubmit={(corrected: FieldValue, note: string) => send({ action: 'correct', value: corrected, ...(note.trim() ? { note } : {}) })}
            onCancel={() => {
              setCorrecting(false);
              setErrors([]);
            }}
          />
          {value.review_status !== 'pending' && (
            <button className="btn ghost small approve-instead" disabled={review.isPending} onClick={() => send({ action: 'approve' })}>
              or approve the {isGap ? 'gap' : 'model value'} instead
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function StatusTags({ value }: { value: ValueView }) {
  const tags: { cls: string; text: string }[] = [];
  if (value.change.kind === 'changed') tags.push({ cls: 'changed', text: 'changed' });
  if (value.change.kind === 'added') tags.push({ cls: 'new', text: 'new field' });
  if (value.gap && value.review_status === 'pending') tags.push({ cls: 'gap', text: 'gap' });
  if (value.review_status === 'approved') tags.push({ cls: 'approved', text: value.gap ? 'gap confirmed' : 'approved' });
  if (value.review_status === 'corrected') tags.push({ cls: 'corrected', text: 'corrected' });
  if (value.review_status === 'carried_over') tags.push({ cls: 'carried', text: '↺ carried over' });
  return (
    <>
      {tags.map((t) => (
        <span key={t.text} className={`tag ${t.cls}`}>
          {t.text}
        </span>
      ))}
    </>
  );
}
