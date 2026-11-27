import type { FieldType, MoneyValue, PercentValue } from '@lomi/shared';
import { normalizeForMatch } from './normalized-text.js';

/**
 * Second hallucination defense: the quote exists in the document (checked elsewhere) AND it
 * actually supports the value. Catches "right passage, wrong number" (e.g. value 4.9 with a
 * quote that only says 4.2%). Values arrive already validated for their type's shape.
 */
export function isGrounded(type: FieldType, value: unknown, evidence: string): boolean {
  switch (type) {
    case 'string':
      return fold(evidence).includes(fold(value as string));
    case 'number':
      return [...numbersIn(evidence), ...spelledNumbersIn(evidence)].includes(value as number);
    case 'money':
      return numbersIn(evidence).includes(Number((value as MoneyValue).amount));
    case 'percent':
      return percentsIn(evidence).includes(Number((value as PercentValue).value));
    case 'date':
      return datesIn(evidence).includes(value as string);
  }
}

const fold = (s: string) => normalizeForMatch(s).toLowerCase();

/** "5,230.29" -> 5230.29, "24" -> 24. */
export function numbersIn(text: string): number[] {
  return [...text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, '')));
}

function percentsIn(text: string): number[] {
  return [...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi)].map((m) => Number(m[1]));
}

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** "twenty-four" -> 24, "six" -> 6 (0–99; enough for terms, counts and quantities). */
function spelledNumbersIn(text: string): number[] {
  const words = text.toLowerCase().match(/[a-z]+(?:-[a-z]+)?/g) ?? [];
  const found: number[] = [];
  for (const word of words) {
    const [first = '', second] = word.split('-');
    const tens = TENS.indexOf(first);
    if (tens >= 2) {
      const unit = second ? UNITS.indexOf(second) : 0;
      if (unit >= 0 && unit <= 9) found.push(tens * 10 + unit);
    } else if (!second && UNITS.includes(first)) {
      found.push(UNITS.indexOf(first));
    }
  }
  return found;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAME = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

function iso(year: number, month: number, day: number): string | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Date tokens in a quote, as ISO strings. Numeric slashes are read as US MM/DD/YYYY. */
export function datesIn(text: string): string[] {
  const out: (string | null)[] = [];
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.push(iso(+m[1]!, +m[2]!, +m[3]!));
  for (const m of text.matchAll(new RegExp(`\\b${MONTH_NAME}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'))) {
    out.push(iso(+m[3]!, MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase()) + 1, +m[2]!));
  }
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_NAME}\\.?,?\\s+(\\d{4})\\b`, 'gi'))) {
    out.push(iso(+m[3]!, MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1, +m[1]!));
  }
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) out.push(iso(+m[3]!, +m[1]!, +m[2]!));
  return out.filter((d): d is string => d !== null);
}
