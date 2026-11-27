import { FIELD_REGISTRY, type LlmCandidate } from '@lomi/shared';
import {
  type BaselineValue,
  NormalizedText,
  type ValidatedField,
  decideCarryOver,
  validateCandidates,
} from '../../src/domain/index.js';
import { found, parsedText } from './fixtures.js';

const INVOICE = FIELD_REGISTRY.invoice;

/** What a reviewer has done on v1: everything approved, vendor name corrected. */
function reviewedBaseline(v1: ValidatedField[]): BaselineValue[] {
  return v1.map((field, i) => {
    if (field.kind !== 'value') throw new Error(`v1 ${field.field_key} should be a value`);
    const corrected = field.field_key === 'vendor_name';
    return {
      id: `v1-${field.field_key}`,
      field_key: field.field_key,
      field_type: field.field_type,
      field_value: field.value,
      evidence_text: field.evidence.text,
      review: {
        id: `review-${i}`,
        action: corrected ? 'correct' : 'approve',
        corrected_value: corrected ? 'Meridian Office Supplies, LLC' : null,
        note: corrected ? 'Use the registered name' : null,
        source_type: 'human',
        source_id: null,
      },
    };
  });
}

describe('re-extraction carry-over', () => {
  const v1Text = new NormalizedText(parsedText('invoice-001'));
  const v1 = validateCandidates(
    INVOICE,
    [
      found('invoice_number', 'INV-2025-0847', 'Invoice Number: INV-2025-0847'),
      found('issue_date', '2025-09-14', 'Issue Date: 2025-09-14'),
      found('due_date', '2025-10-14', 'Due Date: 2025-10-14'),
      found('vendor_name', 'Meridian Office Supplies LLC', 'MERIDIAN OFFICE SUPPLIES LLC'),
      found('total_amount', { amount: '5230.29', currency: 'USD' }, 'Total Due: $5,230.29'),
    ],
    v1Text,
  );

  it('revised invoice: exactly the two changed fields go back to pending; the rest carry their review', () => {
    const v2Text = new NormalizedText(parsedText('invoice-001.v2'));
    const v2Candidates: LlmCandidate[] = [
      // The model quotes less this time — same passage, so it still counts as unchanged.
      found('invoice_number', 'INV-2025-0847', 'INV-2025-0847'),
      found('issue_date', '2025-09-14', 'Issue Date: 2025-09-14'),
      found('due_date', '2025-11-13', 'Due Date: 2025-11-13'),
      found('vendor_name', 'Meridian Office Supplies LLC', 'MERIDIAN OFFICE SUPPLIES LLC'),
      found('total_amount', { amount: '6126.45', currency: 'USD' }, 'Total Due: $6,126.45'),
    ];
    const v2 = validateCandidates(INVOICE, v2Candidates, v2Text);
    expect(v2.every((f) => f.kind === 'value')).toBe(true);

    const decisions = decideCarryOver({ newText: v2Text, validated: v2, baseline: reviewedBaseline(v1) });
    const pending = decisions.filter((d) => !d.carry).map((d) => d.field_key);
    const carried = decisions.filter((d) => d.carry).map((d) => d.field_key);

    expect(pending.sort()).toEqual(['due_date', 'total_amount']);
    expect(carried.sort()).toEqual(['invoice_number', 'issue_date', 'vendor_name']);

    // Changed values point at the previous value so the UI can show it beside the new one.
    const total = decisions.find((d) => d.field_key === 'total_amount');
    expect(total).toMatchObject({ change_kind: 'changed', previous_value_id: 'v1-total_amount', carry: null });
    // A correction carries over too, still pointing at the original human review.
    const vendor = decisions.find((d) => d.field_key === 'vendor_name');
    expect(vendor?.carry).toEqual({
      action: 'correct',
      corrected_value: 'Meridian Office Supplies, LLC',
      note: 'Use the registered name',
      root_review_id: 'review-3',
    });
  });

  it('goes back to pending when the evidence changed even though the value is the same', () => {
    // The brief defines "unchanged" by the evidence, not the value: a relabelled line is new
    // evidence and needs a human look, even if the amount happens to match.
    const v2Text = new NormalizedText(
      parsedText('invoice-001').replace('Total Due: $5,230.29', 'Amount Due: $5,230.29'),
    );
    const v2 = validateCandidates(
      INVOICE.filter((f) => f.key === 'total_amount'),
      [found('total_amount', { amount: '5230.29', currency: 'USD' }, 'Amount Due: $5,230.29')],
      v2Text,
    );

    const [total] = decideCarryOver({ newText: v2Text, validated: v2, baseline: reviewedBaseline(v1) });
    expect(total).toMatchObject({ change_kind: 'changed', previous_value_id: 'v1-total_amount', carry: null });
  });

  it('does not carry over when an old bare quote still appears elsewhere but the fact changed', () => {
    // Trap: v2's new paragraph repeats "2025-09-14". If v1 quoted only the bare date and the issue
    // date actually changed, "old quote still present" alone would wrongly carry the approval.
    const v2Raw = parsedText('invoice-001.v2').replace('Issue Date: 2025-09-14', 'Issue Date: 2025-09-20');
    const v2Text = new NormalizedText(v2Raw);
    expect(v2Text.findAll('2025-09-14')).toHaveLength(1); // only in the "supersedes … issued on" sentence

    const baseline = reviewedBaseline(v1).map((p) =>
      p.field_key === 'issue_date' ? { ...p, evidence_text: '2025-09-14' } : p,
    );
    const v2 = validateCandidates(
      INVOICE.filter((f) => f.key === 'issue_date'),
      [found('issue_date', '2025-09-20', 'Issue Date: 2025-09-20')],
      v2Text,
    );

    const [issueDate] = decideCarryOver({ newText: v2Text, validated: v2, baseline });
    expect(issueDate).toMatchObject({ field_key: 'issue_date', change_kind: 'changed', carry: null });
  });
});
