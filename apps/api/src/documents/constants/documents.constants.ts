/** Upload limit. Multer rejects bigger files with 413 before they reach the service. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Every PDF starts with this header; anything else is rejected with 400. */
export const PDF_MAGIC = '%PDF-';

export const PDF_MIME_TYPE = 'application/pdf';

/** Upload transactions write the PDF while holding the document lock; allow for a slow disk. */
export const UPLOAD_TX_TIMEOUT_MS = 15_000;
