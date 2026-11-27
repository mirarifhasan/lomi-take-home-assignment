/**
 * "Verbatim" matching for evidence quotes.
 *
 * A quote matches the document if it is identical after these normalizations only:
 *   1. every whitespace run (spaces, \n, \t, NBSP, …) becomes ONE space; leading/trailing trimmed
 *      — PDF text extraction breaks lines wherever the page wraps; that's layout, not content.
 *   2. Unicode NFKC per code point (ligatures "ﬁ" -> "fi", full-width digits, …)
 *   3. typographic quotes/dashes folded to ASCII (’ -> ', “ -> ", – — -> -)
 * Case, digits, punctuation and word order are preserved: anything else is not verbatim.
 *
 * Matching happens in normalized space; every normalized char remembers the raw span it came
 * from, so a match maps back to exact raw offsets for storage and highlighting.
 */

export interface Span {
  /** Inclusive raw offset. */
  start: number;
  /** Exclusive raw offset. */
  end: number;
}

const TYPOGRAPHIC: Readonly<Record<string, string>> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '′': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '″': '"',
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '–': '-',
  '—': '-',
  '−': '-',
};

const WHITESPACE = /\s/u; // includes \n, \t, NBSP and other Unicode spaces

export class NormalizedText {
  /** Normalized text, used for searching. */
  readonly normalized: string;
  /** starts[i] / ends[i]: raw span of normalized char i. */
  private readonly starts: number[] = [];
  private readonly ends: number[] = [];

  constructor(readonly raw: string) {
    let out = '';
    let pendingSpace: Span | null = null;

    for (let i = 0; i < raw.length; ) {
      const codePoint = raw.codePointAt(i)!;
      const ch = String.fromCodePoint(codePoint);
      const next = i + ch.length;

      if (WHITESPACE.test(ch)) {
        // Collapse a run into one space, emitted lazily (so trailing whitespace is trimmed)
        // and only after some content (so leading whitespace is trimmed).
        if (out.length > 0) pendingSpace = pendingSpace ? { start: pendingSpace.start, end: next } : { start: i, end: next };
      } else {
        if (pendingSpace) {
          out += ' ';
          this.starts.push(pendingSpace.start);
          this.ends.push(pendingSpace.end);
          pendingSpace = null;
        }
        for (const c of TYPOGRAPHIC[ch] ?? ch.normalize('NFKC')) {
          out += c;
          this.starts.push(i);
          this.ends.push(next);
        }
      }
      i = next;
    }
    this.normalized = out;
  }

  /** Raw spans of every (non-overlapping-start) occurrence of `quote`, in document order. */
  findAll(quote: string): Span[] {
    const needle = normalizeForMatch(quote);
    if (!needle) return [];
    const spans: Span[] = [];
    for (let at = this.normalized.indexOf(needle); at !== -1; at = this.normalized.indexOf(needle, at + 1)) {
      spans.push({ start: this.starts[at]!, end: this.ends[at + needle.length - 1]! });
    }
    return spans;
  }

  slice(span: Span): string {
    return this.raw.slice(span.start, span.end);
  }
}

/** The same normalization applied to a free string (quotes, values). */
export function normalizeForMatch(s: string): string {
  return new NormalizedText(s).normalized;
}

export function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}
