import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  AttemptErrorView,
  AttemptView,
  CurrentVersionView,
  DocumentDetail,
  DocumentSummary,
  ProgressView,
  VersionDetail,
  VersionSummary,
} from '@lomi/shared';
import type { VersionMeta } from '../../extraction/types/extraction.types.js';
import type { DocumentVersion, ExtractionAttempt } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { ValueViewService } from '../../values/services/value-view.service.js';
import type { DocumentWithVersions } from '../types/documents.types.js';

/**
 * Read side of documents. Nothing is stored that can be derived:
 *   current version = highest version_no; active version = highest version_no with status extracted;
 *   version error / stage = its latest attempt.
 */
@Injectable()
export class DocumentsQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly values: ValueViewService,
  ) {}

  /** All documents, those needing attention first: failed, then most pending reviews, then newest. */
  async list(): Promise<DocumentSummary[]> {
    const documents = await this.prisma.document.findMany({ include: { versions: { orderBy: { version_no: 'asc' } } } });
    const withVersions = documents.filter((d) => d.versions.length > 0);
    const current = withVersions.map((d) => this.currentOf(d));
    const active = withVersions.map((d) => this.activeOf(d)).filter((v): v is DocumentVersion => !!v);

    const [attempts, counts] = await Promise.all([
      this.prisma.extractionAttempt.findMany({
        where: { version_id: { in: current.map((v) => v.id) } },
        orderBy: { created_at: 'desc' },
      }),
      this.values.countsByVersion(active.map((v) => v.id)),
    ]);

    const summaries = withVersions.map((document): DocumentSummary => {
      const currentVersion = this.currentOf(document);
      const activeVersion = this.activeOf(document);
      return {
        id: document.id,
        type: document.type,
        title: document.title,
        current_version: this.currentVersionView(currentVersion, attempts.filter((a) => a.version_id === currentVersion.id)),
        active_version_no: activeVersion?.version_no ?? null,
        progress: (activeVersion && counts.get(activeVersion.id)) || this.values.emptyCounts(),
        updated_at: currentVersion.updated_at.toISOString(),
      };
    });
    return summaries.sort(
      (a, b) =>
        Number(b.current_version.status === 'failed') - Number(a.current_version.status === 'failed') ||
        b.progress.pending - a.progress.pending ||
        b.updated_at.localeCompare(a.updated_at),
    );
  }

  async detail(documentId: string): Promise<DocumentDetail> {
    const document = await this.load(documentId);
    const current = this.currentOf(document);
    const active = this.activeOf(document);
    const attempts = await this.prisma.extractionAttempt.findMany({
      where: { version_id: current.id },
      orderBy: { created_at: 'desc' },
    });
    return {
      id: document.id,
      type: document.type,
      title: document.title,
      current_version: this.currentVersionView(current, attempts),
      active_version_no: active?.version_no ?? null,
      versions: document.versions.map((v) => this.versionSummary(v)),
      values: active ? await this.values.forVersion(active.id, document.type) : [],
    };
  }

  /** Any version (old ones stay queryable): status, parsed text, values + reviews. */
  async version(documentId: string, versionNo: number): Promise<VersionDetail> {
    const document = await this.load(documentId);
    const version = this.versionOf(document, versionNo);
    const text = version.text_path ? (await this.storage.read(version.text_path)).toString('utf8') : null;
    return {
      document_id: document.id,
      ...this.versionSummary(version),
      text,
      values: await this.values.forVersion(version.id, document.type),
    };
  }

  async progress(documentId: string): Promise<ProgressView> {
    const document = await this.load(documentId);
    const active = this.activeOf(document);
    const counts = active ? (await this.values.countsByVersion([active.id])).get(active.id) : undefined;
    return {
      document_id: document.id,
      version_no: active?.version_no ?? null,
      version_status: (active ?? this.currentOf(document)).status,
      ...(counts ?? this.values.emptyCounts()),
    };
  }

  /** Debug view: every attempt with its prompt, raw response and error, newest first. */
  async attempts(documentId: string): Promise<AttemptView[]> {
    const document = await this.load(documentId);
    const versionNo = new Map(document.versions.map((v) => [v.id, v.version_no]));
    const attempts = await this.prisma.extractionAttempt.findMany({
      where: { document_id: documentId },
      orderBy: { created_at: 'desc' },
    });
    return attempts.map((a) => ({
      id: a.id,
      version_no: versionNo.get(a.version_id) ?? 0,
      stage: a.stage,
      status: a.status,
      error: a.error as AttemptErrorView | null,
      meta: a.meta as Record<string, unknown>,
      prompt: a.prompt as Record<string, unknown> | null,
      response: a.response as Record<string, unknown> | null,
      started_at: a.started_at?.toISOString() ?? null,
      finished_at: a.finished_at?.toISOString() ?? null,
      created_at: a.created_at.toISOString(),
    }));
  }

  /** The original PDF of a version, for the viewer and download. */
  async file(documentId: string, versionNo: number): Promise<{ path: string; name: string; size: number }> {
    const version = this.versionOf(await this.load(documentId), versionNo);
    const meta = version.meta as unknown as VersionMeta;
    return { path: version.file_path, name: meta.file.original_name, size: meta.file.size };
  }

  private async load(documentId: string): Promise<DocumentWithVersions> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      include: { versions: { orderBy: { version_no: 'asc' } } },
    });
    if (!document || document.versions.length === 0) throw new NotFoundException('Document not found');
    return document;
  }

  private versionOf(document: DocumentWithVersions, versionNo: number): DocumentVersion {
    const version = document.versions.find((v) => v.version_no === versionNo);
    if (!version) throw new NotFoundException(`Version ${versionNo} not found`);
    return version;
  }

  private currentOf(document: DocumentWithVersions): DocumentVersion {
    return document.versions[document.versions.length - 1]!;
  }

  private activeOf(document: DocumentWithVersions): DocumentVersion | undefined {
    return document.versions.findLast((v) => v.status === 'extracted');
  }

  /** `attempts` = this version's attempts, newest first. */
  private currentVersionView(version: DocumentVersion, attempts: ExtractionAttempt[]): CurrentVersionView {
    const latest = attempts[0];
    return {
      version_no: version.version_no,
      status: version.status,
      stage: latest?.stage ?? null,
      attempts: attempts.length,
      error: (latest?.error as AttemptErrorView | null) ?? null,
    };
  }

  private versionSummary(version: DocumentVersion): VersionSummary {
    return {
      version_no: version.version_no,
      status: version.status,
      original_name: (version.meta as unknown as VersionMeta).file.original_name,
      created_at: version.created_at.toISOString(),
    };
  }
}
