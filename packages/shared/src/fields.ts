// Enum pattern: const object + same-named union type (see values.ts for why not a TS `enum`).

/** Document types we accept. Mirrors fixtures/expected-fields.json (guarded by a test). */
export const DocumentType = {
  invoice: 'invoice',
  lease: 'lease',
  market_report: 'market_report',
} as const;
export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];

/** The data type of a field — drives validation, evidence grounding and the UI correction input. */
export const FieldType = {
  string: 'string',
  date: 'date',
  money: 'money',
  number: 'number',
  percent: 'percent',
} as const;
export type FieldType = (typeof FieldType)[keyof typeof FieldType];

export interface FieldDefinition {
  key: string;
  type: FieldType;
  label: string;
  /** Sent to the LLM. Disambiguates look-alikes (subtotal vs total, current vs prior period). */
  description: string;
}

export const FIELD_REGISTRY: Record<DocumentType, readonly FieldDefinition[]> = {
  invoice: [
    { key: 'invoice_number', type: 'string', label: 'Invoice number', description: 'The invoice identifier.' },
    { key: 'issue_date', type: 'date', label: 'Issue date', description: 'Date the invoice was issued.' },
    { key: 'due_date', type: 'date', label: 'Due date', description: 'Date payment is due.' },
    {
      key: 'vendor_name',
      type: 'string',
      label: 'Vendor name',
      description: 'Legal name of the company issuing the invoice (the seller, not the bill-to party).',
    },
    {
      key: 'total_amount',
      type: 'money',
      label: 'Total amount',
      description: 'Final amount due, including tax. Not the subtotal.',
    },
  ],
  lease: [
    { key: 'tenant_name', type: 'string', label: 'Tenant name', description: 'Name of the tenant.' },
    { key: 'monthly_rent', type: 'money', label: 'Monthly rent', description: 'Regular monthly rent amount.' },
    { key: 'security_deposit', type: 'money', label: 'Security deposit', description: 'Security deposit amount.' },
    { key: 'lease_start', type: 'date', label: 'Lease start', description: 'Date the lease term begins.' },
    {
      key: 'term_months',
      type: 'number',
      label: 'Term (months)',
      description: 'Length of the initial lease term, in months.',
    },
  ],
  market_report: [
    {
      key: 'report_quarter',
      type: 'string',
      label: 'Report quarter',
      description: 'Reporting period of the report, e.g. "Q3 2025".',
    },
    { key: 'market_area', type: 'string', label: 'Market area', description: 'Geographic market or submarket covered.' },
    {
      key: 'vacancy_rate',
      type: 'percent',
      label: 'Vacancy rate',
      description: 'Overall vacancy rate for the reporting period (not prior periods or forecasts).',
    },
    {
      key: 'average_rent_1br',
      type: 'money',
      label: 'Average rent (1BR)',
      description: 'Average monthly asking rent for a one-bedroom unit in the reporting period.',
    },
    {
      key: 'year_over_year_rent_growth',
      type: 'percent',
      label: 'YoY rent growth',
      description: 'Year-over-year rent growth reported for the period (not a forecast).',
    },
    {
      key: 'median_household_income',
      type: 'money',
      label: 'Median household income',
      description: 'Median household income for the market area.',
    },
  ],
};

export function fieldsFor(type: DocumentType): readonly FieldDefinition[] {
  return FIELD_REGISTRY[type];
}

// ---- Normalized field value shapes. Decimals are strings so float drift is impossible. ----
// Server-side validation of these shapes lives in the API (M2).
export interface MoneyValue {
  amount: string; // "5230.29"
  currency: string | null; // ISO-4217, e.g. "USD"
}
export interface PercentValue {
  value: string; // percentage points, "4.2"
}
/** string: "INV-2025-0847" · date: "2025-10-14" · number: 24 · money · percent */
export type FieldValue = string | number | MoneyValue | PercentValue;
