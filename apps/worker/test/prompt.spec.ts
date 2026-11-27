import { FIELD_REGISTRY } from '@lomi/shared';
import { StageError } from '../src/common/errors/stage.errors.js';
import { PromptService } from '../src/llm/services/prompt.service.js';

const fields = FIELD_REGISTRY.lease.map(({ key, type, description }) => ({ key, type, description }));
const item = (field: string, value: string, extra: Partial<Record<string, string>> = {}) => ({
  field, status: 'found', value, currency: '', evidence: `${field} line`, reason: '', ...extra,
});

describe('PromptService (model output -> candidates)', () => {
  const prompts = new PromptService();

  it('maps the flat string output to typed candidates, passing odd values through for the API to judge', () => {
    const output = {
      fields: [
        item('monthly_rent', '2450.00', { currency: 'USD' }),
        item('security_deposit', '4900.00'),
        item('term_months', 'twelve'),
        item('lease_start', '2025-03-01'),
        { field: 'tenant_name', status: 'not_found', value: '', currency: '', evidence: '', reason: 'Not stated' },
      ],
    };

    expect(prompts.parseOutput(JSON.stringify(output), fields)).toEqual([
      { field: 'monthly_rent', status: 'found', value: { amount: '2450.00', currency: 'USD' }, evidence: 'monthly_rent line', reason: null },
      { field: 'security_deposit', status: 'found', value: { amount: '4900.00', currency: null }, evidence: 'security_deposit line', reason: null },
      { field: 'term_months', status: 'found', value: 'twelve', evidence: 'term_months line', reason: null },
      { field: 'lease_start', status: 'found', value: '2025-03-01', evidence: 'lease_start line', reason: null },
      { field: 'tenant_name', status: 'not_found', value: null, evidence: null, reason: 'Not stated' },
    ]);
  });

  it('treats malformed output as a permanent llm_bad_output failure', () => {
    const error = (() => {
      try {
        prompts.parseOutput('{"fields":[{"field":"term_months"}]}', fields);
      } catch (err) {
        return err;
      }
    })();
    expect(error).toBeInstanceOf(StageError);
    expect(error).toMatchObject({ code: 'llm_bad_output', retryable: false });
  });

  it('keeps the structured-output schema free of unions and optional properties', () => {
    const schema = JSON.stringify(prompts.build({ document_type: 'lease', fields, text: 'x', prompt_version: 'v' }).schema);
    expect(schema).not.toMatch(/anyOf|oneOf|"type":\[/);
  });
});
