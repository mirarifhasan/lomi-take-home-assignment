import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AttemptStage, INTERNAL_TOKEN_HEADER } from '@lomi/shared';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { DispatcherService } from '../../src/extraction/services/dispatcher.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { E2E_ENV } from './e2e-env.js';

export async function createTestApp(): Promise<NestExpressApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  // Global pipe/interceptor/filter come from AppModule (APP_* providers), same as production.
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.enableVersioning({ type: VersioningType.URI }); // as in main.ts
  await app.init();
  return app;
}

/** Empty DB tables, both queues and the storage folder. */
export async function resetState(app: NestExpressApplication): Promise<void> {
  await app
    .get(PrismaService)
    .$executeRawUnsafe('TRUNCATE "reviews", "extracted_values", "extraction_attempts", "document_versions", "documents" CASCADE');
  const dispatcher = app.get(DispatcherService);
  for (const stage of Object.values(AttemptStage)) await dispatcher.queueFor(stage).obliterate({ force: true });
  await rm(E2E_ENV.STORAGE_ROOT, { recursive: true, force: true });
}

/** A fixture PDF stored as v1 with a queued parse attempt — what an upload (or the seed) produces. */
export async function createQueuedVersion(app: NestExpressApplication, documentId: string) {
  const prisma = app.get(PrismaService);
  const pdf = await readFile(fileURLToPath(new URL('../../../../fixtures/documents/invoice-001.pdf', import.meta.url)));
  const filePath = StorageService.pdfPath(documentId, 1);
  const stored = await app.get(StorageService).writeAtomic(filePath, pdf);

  await prisma.document.create({ data: { id: documentId, type: 'invoice', title: `E2E ${documentId}` } });
  const version = await prisma.documentVersion.create({
    data: {
      document_id: documentId,
      version_no: 1,
      file_path: filePath,
      meta: { file: { original_name: 'invoice-001.pdf', mime_type: 'application/pdf', ...stored } },
    },
  });
  const attempt = await prisma.extractionAttempt.create({
    data: { document_id: documentId, version_id: version.id, stage: 'parse' },
  });
  return { version, attempt };
}

/** Plays the worker: POST to an internal callback with the shared token. */
export function callback(app: NestExpressApplication, path: string, body: object) {
  return request(app.getHttpServer())
    .post(`/v1/internal/attempts/${path}`)
    .set(INTERNAL_TOKEN_HEADER, E2E_ENV.INTERNAL_TOKEN)
    .send(body);
}
