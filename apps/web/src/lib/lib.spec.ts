import { formatValue } from './format.js';
import { segments } from './highlight.js';
import { parseRoute } from './router.js';

describe('evidence highlighting', () => {
  const text = 'Subtotal: $5,640.00\nTotal Due: $6,126.45\n';

  it('marks exactly the API offsets and keeps every other character', () => {
    const parts = segments(text, [{ id: 'total', start: 20, end: 40 }]);
    expect(parts).toEqual([
      { kind: 'text', text: 'Subtotal: $5,640.00\n' },
      { kind: 'mark', text: 'Total Due: $6,126.45', id: 'total' },
      { kind: 'text', text: '\n' },
    ]);
    expect(parts.map((p) => p.text).join('')).toBe(text);
  });

  it('drops overlapping and out-of-range spans instead of corrupting the text', () => {
    const parts = segments(text, [
      { id: 'a', start: 20, end: 40 },
      { id: 'b', start: 25, end: 30 }, // inside a
      { id: 'c', start: 30, end: 999 }, // past the end
    ]);
    expect(parts.filter((p) => p.kind === 'mark').map((p) => (p.kind === 'mark' ? p.id : ''))).toEqual(['a']);
    expect(parts.map((p) => p.text).join('')).toBe(text);
  });
});

describe('routes and values', () => {
  it('parses hash routes', () => {
    expect(parseRoute('')).toEqual({ page: 'list' });
    expect(parseRoute('#/documents/doc-invoice-001')).toEqual({ page: 'document', id: 'doc-invoice-001', version: null });
    expect(parseRoute('#/documents/abc/v/2')).toEqual({ page: 'document', id: 'abc', version: 2 });
  });

  it('formats each field type', () => {
    expect(formatValue('money', { amount: '6126.45', currency: 'USD' })).toBe('$6,126.45');
    expect(formatValue('money', { amount: '1985', currency: null })).toBe('1,985');
    expect(formatValue('percent', { value: '4.2' })).toBe('4.2%');
    expect(formatValue('date', '2025-11-13')).toBe('Nov 13, 2025');
    expect(formatValue('number', 24)).toBe('24');
    expect(formatValue('string', null)).toBe('—');
  });
});
