import type { FieldType, FieldValue, MoneyValue, PercentValue } from '@lomi/shared';
import { useState } from 'react';

interface Props {
  type: FieldType;
  initial: FieldValue | null;
  pending: boolean;
  /** Server-side validation messages (422). */
  errors: string[];
  submitLabel: string;
  onSubmit: (value: FieldValue, note: string) => void;
  onCancel: () => void;
}

/** Correction input chosen by field type. Values are sent in the API's normalized shapes. */
export function CorrectionForm({ type, initial, pending, errors, submitLabel, onSubmit, onCancel }: Props) {
  const [text, setText] = useState(() => initialText(type, initial));
  const [currency, setCurrency] = useState(() => (type === 'money' ? ((initial as MoneyValue | null)?.currency ?? '') : ''));
  const [note, setNote] = useState('');

  const submit = () => {
    const raw = text.trim();
    let value: FieldValue;
    if (type === 'money') value = { amount: raw, currency: currency.trim().toUpperCase() || null };
    else if (type === 'percent') value = { value: raw.replace(/%$/, '').trim() };
    else if (type === 'number') value = raw === '' ? Number.NaN : Number(raw);
    else value = raw;
    onSubmit(value, note);
  };

  return (
    <form
      className="correct-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="row">
        <div className="field grow">
          <label>{labelFor(type)}</label>
          <input
            className={`input ${errors.length ? 'invalid' : ''}`}
            type={type === 'date' ? 'date' : 'text'}
            inputMode={type === 'number' || type === 'money' || type === 'percent' ? 'decimal' : undefined}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholderFor(type)}
            autoFocus
          />
        </div>
        {type === 'money' && (
          <div className="field currency">
            <label>Currency</label>
            <input className="input" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="USD" maxLength={3} />
          </div>
        )}
      </div>
      {errors.map((e) => (
        <div key={e} className="hint">
          {e}
        </div>
      ))}
      <div className="field">
        <label>Note (optional)</label>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why the correction?" maxLength={2000} />
      </div>
      <div className="actions">
        <button className="btn primary small" type="submit" disabled={pending}>
          {pending ? 'Saving…' : submitLabel}
        </button>
        <button className="btn ghost small" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function initialText(type: FieldType, value: FieldValue | null): string {
  if (value === null) return '';
  if (type === 'money') return (value as MoneyValue).amount;
  if (type === 'percent') return (value as PercentValue).value;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function labelFor(type: FieldType): string {
  return { money: 'Amount', percent: 'Percent', date: 'Date', number: 'Number', string: 'Value' }[type];
}

function placeholderFor(type: FieldType): string {
  return { money: '5230.29', percent: '4.2', date: '', number: '24', string: '' }[type];
}
