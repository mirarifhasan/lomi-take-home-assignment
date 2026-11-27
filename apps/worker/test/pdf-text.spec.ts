import { readFile } from 'node:fs/promises';
import { PdfTextService } from '../src/parse/services/pdf-text.service.js';

const fixture = (relative: string) => new URL(`../../../${relative}`, import.meta.url);

// Evidence offsets are positions in parsed.txt, and the API's domain tests run on these texts.
// If the parser (or its version) changes its output, offsets shift: this test catches it.
describe('PdfTextService (unpdf, pinned)', () => {
  const parser = new PdfTextService();

  it.each(['invoice-001', 'invoice-001.v2', 'lease-excerpt-001', 'market-report-excerpt-001'])(
    'turns %s.pdf into exactly the text the API tests are built on',
    async (name) => {
      const pdf = await readFile(fixture(`fixtures/documents/${name}.pdf`));
      const expected = await readFile(fixture(`apps/api/test/fixtures/parsed/${name}.txt`), 'utf8');

      const { text, pages } = await parser.extract(pdf);

      expect(text).toBe(expected);
      expect(pages).toBeGreaterThan(0);
    },
  );
});
