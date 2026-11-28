import type { FieldType, FieldValue, MoneyValue, PercentValue } from '@lomi/shared';

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Human-readable value for a field type. Never throws: unexpected shapes fall back to JSON. */
export function formatValue(type: FieldType, value: FieldValue | null | undefined): string {
  if (value === null || value === undefined) return '—';
  switch (type) {
    case 'money': {
      const money = value as MoneyValue;
      const amount = Number(money.amount);
      if (!Number.isFinite(amount)) return String(money.amount);
      if (money.currency) {
        try {
          return new Intl.NumberFormat('en-US', { style: 'currency', currency: money.currency }).format(amount);
        } catch {
          return `${money.amount} ${money.currency}`;
        }
      }
      return new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(amount);
    }
    case 'percent':
      return `${(value as PercentValue).value}%`;
    case 'date': {
      const iso = value as string;
      const date = new Date(`${iso}T00:00:00Z`);
      return Number.isNaN(date.getTime()) ? iso : DATE_FORMAT.format(date);
    }
    case 'number':
      return new Intl.NumberFormat('en-US').format(value as number);
    default:
      return typeof value === 'string' ? value : JSON.stringify(value);
  }
}

/** The normalized form shown next to a formatted value (e.g. the ISO date or currency code). */
export function valueDetail(type: FieldType, value: FieldValue | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (type === 'date') return value as string;
  if (type === 'money') return (value as MoneyValue).currency;
  return null;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  invoice: 'Invoice',
  lease: 'Lease',
  market_report: 'Market report',
};

export const GAP_REASON_LABELS: Record<string, string> = {
  not_found: 'not found',
  evidence_not_verbatim: 'quote not in document',
  value_not_in_evidence: 'value not in quote',
  invalid_format: 'invalid format',
  model_omitted: 'not returned',
};
