import type { NestExpressApplication } from '@nestjs/platform-express';
import { AttemptStage, type LlmJob } from '@lomi/shared';
import { DispatcherService } from '../src/extraction/services/dispatcher.service.js';
import { ReconcilerService } from '../src/extraction/services/reconciler.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { StorageService } from '../src/storage/storage.service.js';
import { found, parsedText } from './domain/fixtures.js';
import { callback, createQueuedVersion, createTestApp, resetState } from './setup/test-app.js';

const INVOICE_V1_CANDIDATES = [
  found('invoice_number', 'INV-2025-0847', 'Invoice Number: INV-2025-0847'),
  found('issue_date', '2025-09-14', 'Issue Date: 2025-09-14'),
  found('due_date', '2025-10-14', 'Due Date: 2025-10-14'),
  found('vendor_name', 'Meridian Office Supplies LLC', 'MERIDIAN OFFICE SUPPLIES LLC'),
  found('total_amount', { amount: '5230.29', currency: 'USD' }, 'Total Due: $5,230.29'),
];

describe('extraction coordination (e2e: Postgres + Redis, worker played by the test)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let dispatcher: DispatcherService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    dispatcher = app.get(DispatcherService);
  });
  beforeEach(() => resetState(app));
  afterAll(() => app?.close());

  /** What the worker's parse stage does: write parsed.txt where the API said, report its sha. */
  async function workerParses(versionId: string, documentId: string) {
    const text = parsedText('invoice-001');
    const stored = await app.get(StorageService).writeAtomic(StorageService.textPath(documentId, 1), Buffer.from(text));
    return { sha256: stored.sha256, parser: 'unpdf@2.2.3', pages: 1, chars: text.length, versionId };
  }

  it('chains parse -> llm through the queues, and a replayed completion never duplicates values', async () => {
    const { version, attempt } = await createQueuedVersion(app, 'doc-e2e-flow');
    await dispatcher.dispatch(attempt.id);
    expect(await dispatcher.jobState(attempt)).toMatchObject({ state: 'waiting' });

    await callback(app, `${attempt.id}/start`, { try: 1 }).expect(200);
    const text = await workerParses(version.id, version.document_id);
    const parsed = await callback(app, `${attempt.id}/complete/parse`, {
      text: { sha256: text.sha256, parser: text.parser, pages: text.pages, chars: text.chars },
    }).expect(200);

    // The API (not the worker) chained the llm stage, with a self-describing payload.
    const llmAttemptId: string = parsed.body.data.next_attempt_id;
    const llmJob = await dispatcher.queueFor(AttemptStage.llm).getJob(llmAttemptId);
    expect(llmJob?.data as LlmJob | undefined).toMatchObject({
      text: { path: 'documents/doc-e2e-flow/v1/parsed.txt', sha256: text.sha256 },
    });

    await callback(app, `${llmAttemptId}/start`, { try: 1 }).expect(200);
    const completion = { prompt: { system: 'p' }, response: { id: 'r' }, meta: { model: 'fake' }, candidates: INVOICE_V1_CANDIDATES };
    await callback(app, `${llmAttemptId}/complete/llm`, completion).expect(200);
    // Same completion again (e.g. the first response was lost and the worker retried).
    const replay = await callback(app, `${llmAttemptId}/complete/llm`, completion).expect(200);

    expect(replay.body).toEqual({ status: 200, message: 'Extraction recorded', data: { version_status: 'extracted' } });
    expect(await prisma.extractedValue.count({ where: { version_id: version.id } })).toBe(5);
    expect(await prisma.documentVersion.findUniqueOrThrow({ where: { id: version.id } })).toMatchObject({ status: 'extracted' });
  });

  it('after a Redis flush, the reconciler re-dispatches queued and running work from Postgres', async () => {
    const lost = await createQueuedVersion(app, 'doc-e2e-queued'); // its enqueue never reached Redis
    const running = await createQueuedVersion(app, 'doc-e2e-running');
    await dispatcher.dispatch(running.attempt.id);
    await callback(app, `${running.attempt.id}/start`, { try: 1 }).expect(200);

    // FLUSHALL equivalent for our queues.
    for (const stage of Object.values(AttemptStage)) await dispatcher.queueFor(stage).obliterate({ force: true });

    const report = await app.get(ReconcilerService).reconcileOnce();
    expect(report).toMatchObject({ checked: 2, requeued: 1, retried: 1, failed: 0 });

    // Queued attempt: same attempt, same jobId, back in the queue.
    expect(await dispatcher.jobState(lost.attempt)).toMatchObject({ state: 'waiting' });
    // Running attempt: abandoned, and a fresh attempt of the same stage was dispatched.
    const attempts = await prisma.extractionAttempt.findMany({
      where: { version_id: running.version.id },
      orderBy: { created_at: 'asc' },
    });
    expect(attempts.map((a) => a.status)).toEqual(['abandoned', 'queued']);
    expect(await dispatcher.jobState(attempts[1]!)).toMatchObject({ state: 'waiting' });
  });

  it('refuses late callbacks for a superseded version and changes nothing', async () => {
    const { version, attempt } = await createQueuedVersion(app, 'doc-e2e-superseded');
    await callback(app, `${attempt.id}/start`, { try: 1 }).expect(200);
    const text = await workerParses(version.id, version.document_id);

    // A newer version arrived mid-extraction (M5's upload does exactly this in its transaction).
    await prisma.documentVersion.update({ where: { id: version.id }, data: { status: 'superseded' } });
    await prisma.extractionAttempt.update({ where: { id: attempt.id }, data: { status: 'cancelled' } });

    const late = await callback(app, `${attempt.id}/complete/parse`, {
      text: { sha256: text.sha256, parser: text.parser, pages: text.pages, chars: text.chars },
    }).expect(409);

    expect(late.body).toMatchObject({ status: 409, message: 'error', data: null });
    const after = await prisma.documentVersion.findUniqueOrThrow({ where: { id: version.id } });
    expect(after).toMatchObject({ status: 'superseded', text_path: null });
    expect(await prisma.extractionAttempt.count({ where: { version_id: version.id } })).toBe(1); // no llm stage chained
  });
});
