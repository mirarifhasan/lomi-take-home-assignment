export interface Span {
  id: string;
  start: number;
  end: number;
}

export type Segment = { kind: 'text'; text: string } | { kind: 'mark'; text: string; id: string };

/**
 * Splits text into plain and highlighted segments. Offsets come from the API (exact slices of
 * parsed.txt). Out-of-range spans are ignored; an overlapping span is dropped rather than
 * nested (two fields quoting the same line highlight once).
 */
export function segments(text: string, spans: Span[]): Segment[] {
  const valid = spans
    .filter((s) => s.start >= 0 && s.end <= text.length && s.start < s.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const out: Segment[] = [];
  let cursor = 0;
  for (const span of valid) {
    if (span.start < cursor) continue; // overlaps the previous highlight
    if (span.start > cursor) out.push({ kind: 'text', text: text.slice(cursor, span.start) });
    out.push({ kind: 'mark', text: text.slice(span.start, span.end), id: span.id });
    cursor = span.end;
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
  return out;
}
