import { Injectable } from '@nestjs/common';
import { extractText, getDocumentProxy } from 'unpdf';
import type { ParsedPdf } from '../types/parse.types.js';

/** PDF bytes -> plain text (pages merged), via unpdf (PDF.js). Deterministic for a given PDF. */
@Injectable()
export class PdfTextService {
  async extract(pdf: Buffer): Promise<ParsedPdf> {
    // PDF.js takes ownership of (and may detach) the buffer it is given, so pass a copy.
    const document = await getDocumentProxy(new Uint8Array(pdf));
    try {
      const { text, totalPages } = await extractText(document, { mergePages: true });
      return { text, pages: totalPages };
    } finally {
      await document.loadingTask.destroy(); // frees PDF.js resources (fonts, worker port)
    }
  }
}
