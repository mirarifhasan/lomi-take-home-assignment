import type { Prisma } from '../../generated/prisma/client.js';

/** The part of multer's file object we use (memory storage). Avoids a @types/multer dependency. */
export interface UploadedPdf {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** What a new version row needs from the stored file. */
export interface StoredPdf {
  path: string;
  original_name: string;
  size: number;
  sha256: string;
}

export type DocumentWithVersions = Prisma.DocumentGetPayload<{ include: { versions: true } }>;
