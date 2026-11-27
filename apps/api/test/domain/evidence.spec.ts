import { FIELD_REGISTRY } from '@lomi/shared';
import { NormalizedText, validateCandidates } from '../../src/domain/index.js';
import { found, notFound, parsedText } from './fixtures.js';

describe('evidence validation (hallucination defense)', () => {
  it('accepts a quote that spans a PDF line break, storing exact raw offsets', () => {
    const text = new NormalizedText(parsedText('lease-excerpt-001'));
    const [termMonths] = validateCandidates(
      [{ key: 'term_months', type: 'number' }],
      [found('term_months', 24, 'The initial term of this Lease shall be twenty-four (24) months')],
      text,
    );

    expect(termMonths).toMatchObject({ kind: 'value', value: 24 });
    if (termMonths?.kind !== 'value') throw new Error('expected a value');
    // The canonical evidence is the raw document slice, including the original newline.
    expect(termMonths.evidence.text).toBe('The initial term of this Lease shall be twenty-four (24)\nmonths');
    expect(text.raw.slice(termMonths.evidence.start, termMonths.evidence.end)).toBe(termMonths.evidence.text);
  });

  it('turns a hallucinated quote, an unsupported value and a missing field into gaps — never values', () => {
    const text = new NormalizedText(parsedText('market-report-excerpt-001'));
    const results = validateCandidates(
      FIELD_REGISTRY.market_report,
      [
        found('report_quarter', 'Q3 2025', 'Reporting Period: Q3 2025'),
        // Quote invented by the model: not in the document.
        found('market_area', 'Eastport Downtown', 'Market Area: Eastport Downtown'),
        // Real quote, wrong number (the prior-quarter distractor).
        found('vacancy_rate', { value: '4.9' }, 'The overall vacancy rate declined to 4.2%'),
        found('average_rent_1br', { amount: '1985', currency: 'USD' }, 'one-bedroom unit reached $1,985 per month'),
        // year_over_year_rent_growth omitted by the model entirely.
        notFound('median_household_income', 'The excerpt does not mention household income.'),
      ],
      text,
    );
    const byKey = Object.fromEntries(results.map((r) => [r.field_key, r]));

    expect(byKey.report_quarter).toMatchObject({ kind: 'value', value: 'Q3 2025' });
    expect(byKey.average_rent_1br).toMatchObject({ kind: 'value' });
    expect(byKey.market_area).toMatchObject({ kind: 'gap', reason: 'evidence_not_verbatim' });
    expect(byKey.vacancy_rate).toMatchObject({ kind: 'gap', reason: 'value_not_in_evidence' });
    expect(byKey.year_over_year_rent_growth).toMatchObject({ kind: 'gap', reason: 'model_omitted' });
    expect(byKey.median_household_income).toMatchObject({
      kind: 'gap',
      reason: 'not_found',
      detail: 'The excerpt does not mention household income.',
    });
  });
});
