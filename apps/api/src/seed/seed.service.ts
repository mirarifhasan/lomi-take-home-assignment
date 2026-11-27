import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DOCUMENT_TYPES, type DocumentType } from '@lomi/shared';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { ManifestEntry, SeedResult } from './seed.types.js';

/**
 * Seeds version 1 of every fixture document (the brief: "seed only version 1").
 * Idempotent: a document that already has a version is left untouched.
 *
 * It deliberately does NOT enqueue anything. It writes `queued` rows only; the API's boot
 * reconciler dispatches them, so every fresh start exercises the recovery path.
 */
@Injectable()
export class SeedService {
  private readonly logger = new Logger(SeedService.name);
  private readonly fixturesDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService<EnvironmentVariables, true>,
  ) {
    this.fixturesDir = config.get('FIXTURES_DIR', { infer: true });
  }

  async run(): Promise<SeedResult> {
    const manifest = JSON.parse(
      await readFile(path.join(this.fixturesDir, 'documents.json'), 'utf8'),
    ) as ManifestEntry[];
    const result: SeedResult = { seeded: [], skipped: [] };

    for (const entry of manifest) {
      const type = this.documentType(entry);
      const v1 = entry.versions.find((v) => v.version === 1);
      if (!v1) throw new Error(`Fixture ${entry.id} has no version 1`);

      const existing = await this.prisma.documentVersion.count({ where: { document_id: entry.id } });
      if (existing > 0) {
        result.skipped.push(entry.id);
        continue;
      }

      // File first, then the DB transaction: an orphan file is harmless; a row without its file is not.
      const filePath = StorageService.pdfPath(entry.id, 1);
      const pdf = await readFile(path.join(this.fixturesDir, v1.file));
      const stored = await this.storage.writeAtomic(filePath, pdf);

      await this.prisma.$transaction(async (tx) => {
        await tx.document.upsert({
          where: { id: entry.id },
          create: { id: entry.id, type, title: entry.title },
          update: {},
        });
        const version = await tx.documentVersion.create({
          data: {
            document_id: entry.id,
            version_no: 1,
            status: 'queued',
            file_path: filePath,
            meta: {
              file: {
                original_name: path.basename(v1.file),
                mime_type: 'application/pdf',
                size: stored.size,
                sha256: stored.sha256,
              },
            },
          },
        });
        await tx.extractionAttempt.create({
          data: { document_id: entry.id, version_id: version.id, stage: 'parse', status: 'queued' },
        });
      });
      result.seeded.push(entry.id);
    }

    this.logger.log(
      `seeded [${result.seeded.join(', ') || '-'}], already present [${result.skipped.join(', ') || '-'}]`,
    );
    return result;
  }

  private documentType(entry: ManifestEntry): DocumentType {
    if (!(DOCUMENT_TYPES as readonly string[]).includes(entry.type)) {
      throw new Error(`Fixture ${entry.id} has unknown type "${entry.type}"`);
    }
    return entry.type as DocumentType;
  }
}
