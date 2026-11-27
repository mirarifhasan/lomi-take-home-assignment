import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DocumentType, FIELD_REGISTRY } from '../src/index.js';

const expectedFields = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../fixtures/expected-fields.json', import.meta.url)), 'utf8'),
) as Record<string, { field: string; type: string }[]>;

// Single guard: our registry must not drift from the brief's fixture definition.
describe('FIELD_REGISTRY', () => {
  it('matches fixtures/expected-fields.json exactly (keys, order, types)', () => {
    expect(Object.keys(expectedFields).sort()).toEqual(Object.values(DocumentType).sort());
    for (const type of Object.values(DocumentType)) {
      expect(FIELD_REGISTRY[type].map((f) => ({ field: f.key, type: f.type }))).toEqual(expectedFields[type]);
    }
  });
});
