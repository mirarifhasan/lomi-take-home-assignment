import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AttemptStage, type RetryResult, type UploadResult } from '@lomi/shared';
import { DispatcherService } from '../../extraction/services/dispatcher.service.js';
import { LIVE_ATTEMPT_STATUSES, LIVE_VERSION_STATUSES } from '../../extraction/constants/extraction.constants.js';
import type { VersionMeta } from '../../extraction/types/extraction.types.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { PDF_MAGIC, PDF_MIME_TYPE, UPLOAD_TX_TIMEOUT_MS } from '../constants/documents.constants.js';
import type { CreateDocumentDto } from '../dto/create-document.dto.js';
import type { StoredPdf, UploadedPdf } from '../types/documents.types.js';

/**
 * Document commands: upload (new document / new version) and retry. Each one commits its rows
 * first and enqueues after the commit (best effort: if Redis is down, the reconciler delivers).
 * The PDF is always on disk before the row that points at it is committed.
 */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly dispatcher: DispatcherService,
  ) {}

  async create(dto: CreateDocumentDto, file: UploadedPdf | undefined): Promise<UploadResult> {
    const pdf = this.assertPdf(file);
    const documentId = randomUUID();
    const stored = await this.storePdf(documentId, 1, pdf);

    const attemptId = await this.prisma.$transaction(async (tx) => {
      await tx.document.create({
        data: { id: documentId, type: dto.type, title: dto.title?.trim() || this.titleFrom(pdf.originalname) },
      });
      return this.insertVersion(tx, documentId, 1, stored);
    });
    await this.dispatcher.dispatch(attemptId);
    return { document_id: documentId, version_no: 1, version_status: 'queued', duplicate: false };
  }

  /**
   * New version of an existing document. Under the document lock:
   *   byte-identical to the current version -> return it, create nothing (duplicate: true)
   *   otherwise -> store the PDF as v<n+1>, supersede in-flight versions (their attempts are
   *   cancelled; the worker gets 409 on its next callback and stops), queue the parse stage.
   * The PDF is written inside the lock so two concurrent uploads can't claim the same v<n>.
   */
  async addVersion(documentId: string, file: UploadedPdf | undefined): Promise<UploadResult> {
    const pdf = this.assertPdf(file);
    const sha256 = StorageService.sha256(pdf.buffer);

    const outcome = await this.prisma.$transaction(
      async (tx) => {
        const document = await tx.document.findUnique({ where: { id: documentId }, select: { id: true } });
        if (!document) throw new NotFoundException('Document not found');
        await this.prisma.lockDocument(tx, documentId);

        const current = await tx.documentVersion.findFirst({ where: { document_id: documentId }, orderBy: { version_no: 'desc' } });
        if (current && (current.meta as unknown as VersionMeta).file.sha256 === sha256) {
          return { duplicate: true as const, versionNo: current.version_no, status: current.status };
        }

        const versionNo = (current?.version_no ?? 0) + 1;
        const stored = await this.storePdf(documentId, versionNo, pdf);
        await this.supersedeInFlight(tx, documentId);
        const attemptId = await this.insertVersion(tx, documentId, versionNo, stored);
        return { duplicate: false as const, versionNo, attemptId };
      },
      { timeout: UPLOAD_TX_TIMEOUT_MS },
    );

    if (outcome.duplicate) {
      return { document_id: documentId, version_no: outcome.versionNo, version_status: outcome.status, duplicate: true };
    }
    await this.dispatcher.dispatch(outcome.attemptId);
    return { document_id: documentId, version_no: outcome.versionNo, version_status: 'queued', duplicate: false };
  }

  /**
   * Retry a failed current version. Starts at the llm stage when the text is already parsed,
   * so a retry never re-parses. The conditional check runs under the lock: a double click
   * gets 409 the second time.
   */
  async retry(documentId: string): Promise<RetryResult> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const document = await tx.document.findUnique({ where: { id: documentId }, select: { id: true } });
      if (!document) throw new NotFoundException('Document not found');
      await this.prisma.lockDocument(tx, documentId);

      const current = await tx.documentVersion.findFirst({ where: { document_id: documentId }, orderBy: { version_no: 'desc' } });
      if (!current || current.status !== 'failed') {
        throw new ConflictException(`Only a failed version can be retried (current: ${current?.status ?? 'none'})`);
      }
      const stage = current.text_path ? AttemptStage.llm : AttemptStage.parse;
      await tx.documentVersion.update({
        where: { id: current.id },
        // retried_at resets the reconciler's lost-job budget for this version.
        data: { status: 'queued', meta: { ...(current.meta as object), retried_at: new Date().toISOString() } },
      });
      const attempt = await tx.extractionAttempt.create({
        data: { document_id: documentId, version_id: current.id, stage },
      });
      return { versionNo: current.version_no, stage, attemptId: attempt.id };
    });

    await this.dispatcher.dispatch(outcome.attemptId);
    return { document_id: documentId, version_no: outcome.versionNo, version_status: 'queued', stage: outcome.stage };
  }

  private assertPdf(file: UploadedPdf | undefined): UploadedPdf {
    if (!file) throw new BadRequestException('file is required (multipart field "file")');
    if (file.buffer.subarray(0, PDF_MAGIC.length).toString('latin1') !== PDF_MAGIC) {
      throw new BadRequestException('file is not a PDF');
    }
    return file;
  }

  private async storePdf(documentId: string, versionNo: number, pdf: UploadedPdf): Promise<StoredPdf> {
    const filePath = StorageService.pdfPath(documentId, versionNo);
    const { size, sha256 } = await this.storage.writeAtomic(filePath, pdf.buffer);
    return { path: filePath, original_name: path.basename(pdf.originalname), size, sha256 };
  }

  /** In-flight versions lose to the newer upload; their live attempts are cancelled (the fence). */
  private async supersedeInFlight(tx: Prisma.TransactionClient, documentId: string): Promise<void> {
    const inFlight = await tx.documentVersion.findMany({
      where: { document_id: documentId, status: { in: LIVE_VERSION_STATUSES } },
      select: { id: true },
    });
    if (!inFlight.length) return;
    const ids = inFlight.map((v) => v.id);
    await tx.documentVersion.updateMany({ where: { id: { in: ids } }, data: { status: 'superseded' } });
    await tx.extractionAttempt.updateMany({
      where: { version_id: { in: ids }, status: { in: LIVE_ATTEMPT_STATUSES } },
      data: {
        status: 'cancelled',
        finished_at: new Date(),
        error: { code: 'superseded', message: 'A newer version was uploaded', retryable: false },
      },
    });
  }

  /** A queued version with its first (parse) attempt; returns the attempt id to dispatch. */
  private async insertVersion(tx: Prisma.TransactionClient, documentId: string, versionNo: number, stored: StoredPdf): Promise<string> {
    const version = await tx.documentVersion.create({
      data: {
        document_id: documentId,
        version_no: versionNo,
        file_path: stored.path,
        meta: {
          file: { original_name: stored.original_name, mime_type: PDF_MIME_TYPE, size: stored.size, sha256: stored.sha256 },
        },
      },
    });
    const attempt = await tx.extractionAttempt.create({
      data: { document_id: documentId, version_id: version.id, stage: AttemptStage.parse },
    });
    return attempt.id;
  }

  private titleFrom(originalName: string): string {
    return path.basename(originalName).replace(/\.pdf$/i, '') || 'Untitled document';
  }
}
