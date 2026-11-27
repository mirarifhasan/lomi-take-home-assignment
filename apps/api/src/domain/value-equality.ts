import type { FieldType, FieldValue, MoneyValue, PercentValue } from '@lomi/shared';
import { normalizeForMatch } from './normalized-text.js';

/** Semantic equality of two normalized values of the same field type ("2350.00" == "2350"). */
export function sameFieldValue(type: FieldType, a: FieldValue, b: FieldValue): boolean {
  switch (type) {
    case 'money': {
      const x = a as MoneyValue;
      const y = b as MoneyValue;
      return Number(x.amount) === Number(y.amount) && (x.currency ?? null) === (y.currency ?? null);
    }
    case 'percent':
      return Number((a as PercentValue).value) === Number((b as PercentValue).value);
    case 'string':
      return normalizeForMatch(a as string).toLowerCase() === normalizeForMatch(b as string).toLowerCase();
    case 'date':
    case 'number':
      return a === b;
  }
}
