import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { DocumentDetail, LlmCandidate, ValueView } from '@lomi/shared';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { StorageService } from '../src/storage/storage.service.js';
import { found, parsedText } from './domain/fixtures.js';
import { callback, createTestApp, resetState } from './setup/test-app.js';

const PDF_NAMES = ['invoice-001', 'invoice-001.v2'] as const;
const readPdf = (name: string) => readFile(fileURLToPath(new URL(`../../../fixtures/documents/${name}.pdf`, import.meta.url)));

const V1 = [
  found('invoice_number', 'INV-2025-0847', 'Invoice Number: INV-2025-0847'),
  found('issue_date', '2025-09-14', 'Issue Date: 2025-09-14'),
  found('due_date', '2025-10-14', 'Due Date: 2025-10-14'),
  found('vendor_name', 'Meridian Office Supplies LLC', 'MERIDIAN OFFICE SUPPLIES LLC'),
  found('total_amount', { amount: '5230.29', currency: 'USD' }, 'Total Due: $5,230.29'),
];
// v2 is the revised invoice: only the due date and the total changed.
const V2 = V1.map((c) => {
  if (c.field === 'due_date') return found('due_date', '2025-11-13', 'Due Date: 2025-11-13');
  if (c.field === 'total_amount') return found('total_amount', { amount: '6126.45', currency: 'USD' }, 'Total Due: $6,126.45');
  return c;
});

describe('public document API (e2e: upload -> extract -> review -> re-extract)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const pdfs = new Map<string, Buffer>();
  const pdf = (name: string) => pdfs.get(name)!;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    for (const name of PDF_NAMES) pdfs.set(name, await readPdf(name));
  });
  beforeEach(() => resetState(app));
  afterAll(() => app?.close());

  const upload = (name: string) => http().post(`/v1/documents`).field('type', 'invoice').attach('file', pdf(name), `${name}.pdf`);
  const uploadVersion = (documentId: string, name: string) =>
    http().post(`/v1/documents/${documentId}/versions`).attach('file', pdf(name), `${name}.pdf`);
  const detail = async (documentId: string): Promise<DocumentDetail> =>
    (await http().get(`/v1/documents/${documentId}`).expect(200)).body.data;
  const byField = (values: ValueView[]) => Object.fromEntries(values.map((v) => [v.field_key, v]));

  /** Plays the worker for a version's queued parse attempt: parse (fixture text) then llm (candidates). */
  async function workerExtracts(documentId: string, versionNo: number, textName: string, candidates: LlmCandidate[]) {
    const version = await prisma.documentVersion.findUniqueOrThrow({
      where: { document_id_version_no: { document_id: documentId, version_no: versionNo } },
    });
    const parse = await prisma.extractionAttempt.findFirstOrThrow({ where: { version_id: version.id, stage: 'parse' } });
    await callback(app, `${parse.id}/start`, { try: 1 }).expect(200);
    const text = parsedText(textName);
    const { sha256 } = await app.get(StorageService).writeAtomic(StorageService.textPath(documentId, versionNo), Buffer.from(text));
    const parsed = await callback(app, `${parse.id}/complete/parse`, {
      text: { sha256, parser: 'unpdf@2.2.3', pages: 1, chars: text.length },
    }).expect(200);
    const llmId: string = parsed.body.data.next_attempt_id;
    await callback(app, `${llmId}/start`, { try: 1 }).expect(200);
    await callback(app, `${llmId}/complete/llm`, { prompt: { system: 'p' }, response: { id: 'r' }, meta: {}, candidates }).expect(200);
  }

  it('carries reviews over to v2 for unchanged evidence; only the changed fields need review', async () => {
    const created = await upload('invoice-001').expect(202);
    const documentId: string = created.body.data.document_id;
    expect(created.body.data).toMatchObject({ version_no: 1, version_status: 'queued', duplicate: false });
    await workerExtracts(documentId, 1, 'invoice-001', V1);

    // Review v1: approve four fields, correct one (the reviewer prefers the legal name's casing).
    const v1 = byField((await detail(documentId)).values);
    for (const key of ['invoice_number', 'issue_date', 'due_date', 'total_amount']) {
      await http().post(`/v1/values/${v1[key]!.id}/review`).send({ action: 'approve', expected_review_id: null }).expect(201);
    }
    const corrected = await http()
      .post(`/v1/values/${v1.vendor_name!.id}/review`)
      .send({ action: 'correct', value: 'Meridian Office Supplies, LLC', expected_review_id: null })
      .expect(201);
    expect(corrected.body.data).toMatchObject({ review_status: 'corrected', effective_value: 'Meridian Office Supplies, LLC' });

    // Review rules: a stale expected_review_id loses (409); a malformed correction is 422.
    await http().post(`/v1/values/${v1.vendor_name!.id}/review`).send({ action: 'approve', expected_review_id: null }).expect(409);
    const invalid = await http()
      .post(`/v1/values/${v1.total_amount!.id}/review`)
      .send({ action: 'correct', value: { amount: '6,126.45' }, expected_review_id: v1.total_amount!.id })
      .expect(409); // stale review id is checked first
    expect(invalid.body.errors[0]).toMatch(/refresh/);
    const reviewedTotal = (await detail(documentId)).values.find((v) => v.field_key === 'total_amount')!;
    await http()
      .post(`/v1/values/${reviewedTotal.id}/review`)
      .send({ action: 'correct', value: { amount: '6,126.45' }, expected_review_id: reviewedTotal.review!.id })
      .expect(422);

    // Re-uploading the same bytes creates nothing.
    const same = await uploadVersion(documentId, 'invoice-001').expect(200);
    expect(same.body.data).toMatchObject({ version_no: 1, duplicate: true });

    // v2: re-extraction with carry-over.
    await uploadVersion(documentId, 'invoice-001.v2').expect(202);
    await workerExtracts(documentId, 2, 'invoice-001.v2', V2);

    const after = await detail(documentId);
    expect(after.active_version_no).toBe(2);
    const v2 = byField(after.values);
    const pending = after.values.filter((v) => v.review_status === 'pending').map((v) => v.field_key);
    expect(pending.sort()).toEqual(['due_date', 'total_amount']);
    expect(v2.total_amount!.change).toMatchObject({
      kind: 'changed',
      previous: { version_no: 1, effective_value: { amount: '5230.29', currency: 'USD' }, review: { action: 'approve' } },
    });
    // The human correction travels with the unchanged evidence.
    expect(v2.vendor_name).toMatchObject({
      review_status: 'carried_over',
      effective_value: 'Meridian Office Supplies, LLC',
      review: { action: 'correct', source_type: 'carry_over' },
    });
    expect((await http().get(`/v1/documents/${documentId}/progress`).expect(200)).body.data).toMatchObject({
      version_no: 2, total: 5, pending: 2, carried_over: 3, gaps: 0,
    });

    // History spans versions; old versions stay queryable but are no longer reviewable.
    const history = (await http().get(`/v1/values/${v2.vendor_name!.id}/reviews`).expect(200)).body.data;
    expect(history.map((h: { version_no: number; source_type: string }) => [h.version_no, h.source_type])).toEqual([
      [2, 'carry_over'],
      [1, 'human'],
    ]);
    expect((await http().get(`/v1/documents/${documentId}/versions/1`).expect(200)).body.data.values).toHaveLength(5);
    await http().post(`/v1/values/${v1.issue_date!.id}/review`).send({ action: 'approve', expected_review_id: v1.issue_date!.id }).expect(409);
  });

  it('supersedes an in-flight version on upload, and retries only a failed one', async () => {
    // Upload validation.
    await http().post(`/v1/documents`).field('type', 'invoice').attach('file', Buffer.from('hello'), 'x.pdf').expect(400);
    await http().post(`/v1/documents`).field('type', 'receipt').attach('file', pdf('invoice-001'), 'a.pdf').expect(400);

    const documentId: string = (await upload('invoice-001').expect(202)).body.data.document_id;
    const v1Parse = await prisma.extractionAttempt.findFirstOrThrow({ where: { document_id: documentId } });
    await callback(app, `${v1Parse.id}/start`, { try: 1 }).expect(200);

    // v2 arrives while v1 is extracting: v1 is superseded, and the worker's late callback is refused.
    await uploadVersion(documentId, 'invoice-001.v2').expect(202);
    const versions = await prisma.documentVersion.findMany({ where: { document_id: documentId }, orderBy: { version_no: 'asc' } });
    expect(versions.map((v) => v.status)).toEqual(['superseded', 'queued']);
    expect(await prisma.extractionAttempt.findUniqueOrThrow({ where: { id: v1Parse.id } })).toMatchObject({ status: 'cancelled' });
    await callback(app, `${v1Parse.id}/fail`, { error: { code: 'x', message: 'late' }, retryable: true, final: true }).expect(409);

    // Retry: only a failed current version.
    await http().post(`/v1/documents/${documentId}/retry`).expect(409);
    const v2Parse = await prisma.extractionAttempt.findFirstOrThrow({ where: { version_id: versions[1]!.id } });
    await callback(app, `${v2Parse.id}/start`, { try: 1 }).expect(200);
    await callback(app, `${v2Parse.id}/fail`, { error: { code: 'pdf_unreadable', message: 'boom' }, retryable: false, final: true }).expect(200);

    const failed = await detail(documentId);
    expect(failed.current_version).toMatchObject({ version_no: 2, status: 'failed', error: { code: 'pdf_unreadable' } });
    const retried = await http().post(`/v1/documents/${documentId}/retry`).expect(202);
    expect(retried.body.data).toMatchObject({ version_no: 2, version_status: 'queued', stage: 'parse' });
    await http().post(`/v1/documents/${documentId}/retry`).expect(409); // double click
  });
});
