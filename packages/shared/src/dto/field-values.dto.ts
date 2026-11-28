import { IsOptional, Matches, type ValidationError, isNumber, isString } from 'class-validator';
import type { FieldType, MoneyValue, PercentValue } from '../fields.js';
import { validateObject } from './validate.js';

const DECIMAL = /^-?\d+(\.\d+)?$/;
const DECIMAL_MESSAGE = 'must be a decimal string, e.g. "5230.29"';
const PERCENT_MESSAGE = 'percentage points as a decimal string, e.g. "4.2"';

export class MoneyValueDto implements MoneyValue {
  @Matches(DECIMAL, { message: DECIMAL_MESSAGE })
  amount: string;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'must be an ISO-4217 code, e.g. "USD"' })
  currency: string | null;
}

export class PercentValueDto implements PercentValue {
  @Matches(DECIMAL, { message: PERCENT_MESSAGE })
  value: string;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Errors for a normalized field value of the given type ([] = valid). Used for extracted values
 * (invalid => gap `invalid_format`) and, in the review API, for reviewer corrections.
 * Each message is a predicate that reads after a subject: "value must be a real date",
 * "Extracted value has an invalid amount (must be a decimal string, e.g. "5230.29")".
 */
export function fieldValueErrors(type: FieldType, value: unknown): string[] {
  switch (type) {
    case 'string':
      return isString(value) && value.trim().length > 0 ? [] : ['must be a non-empty string'];
    case 'date':
      return isString(value) && isCalendarDate(value) ? [] : ['must be a real date as "YYYY-MM-DD"'];
    case 'number':
      return isNumber(value, { allowNaN: false, allowInfinity: false }) ? [] : ['must be a finite number'];
    case 'money': {
      if (typeof value !== 'object' || value === null) return ['must be { amount, currency }'];
      const money = { currency: null, ...(value as object) };
      return partErrors(validateObject(MoneyValueDto, money));
    }
    case 'percent':
      if (typeof value !== 'object' || value === null) return ['must be { value }'];
      return partErrors(validateObject(PercentValueDto, value));
  }
}

/** "has an invalid amount (must be …)" per failed part of a money / percent value. */
function partErrors(errors: ValidationError[]): string[] {
  return errors.flatMap((e) =>
    Object.entries(e.constraints ?? {}).map(([constraint, message]) =>
      constraint === 'whitelistValidation' ? `has an unexpected part "${e.property}"` : `has an invalid ${e.property} (${message})`,
    ),
  );
}
