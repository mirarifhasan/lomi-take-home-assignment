import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type ParseJob, QUEUES } from '@lomi/shared';
import { ParseJobDto } from '@lomi/shared/dto';
import type { Job } from 'bullmq';
import { AttemptRunnerService } from '../../attempts/services/attempt-runner.service.js';
import { StageError } from '../../common/errors/stage.errors.js';
import { InternalApiClient } from '../../common/http-clients/internal-api/internal-api.client.js';
import { jobPayload } from '../../common/job-payload.js';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { StorageService } from '../../storage/storage.service.js';
import { PARSER } from '../constants/parse.constants.js';
import { PdfTextService } from '../services/pdf-text.service.js';

/**
 * parse stage: original.pdf -> parsed.txt (atomic write) -> POST .../complete/parse.
 * The API then records the text checkpoint and queues the llm stage; this stage never runs
 * again for the version once that checkpoint exists (an LLM retry can't re-parse).
 * Retry policy (attempts/backoff) is set by the API at enqueue time.
 */
@Processor(QUEUES.parse, { lockDuration: 30_000 })
export class ParseProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(ParseProcessor.name);

  constructor(
    private readonly config: ConfigService<EnvironmentVariables, true>,
    private readonly runner: AttemptRunnerService,
    private readonly api: InternalApiClient,
    private readonly storage: StorageService,
    private readonly pdfText: PdfTextService,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.get('PARSE_CONCURRENCY', { infer: true });
    this.logger.log(`consuming "${QUEUES.parse}" (concurrency ${this.worker.concurrency}, ${PARSER})`);
  }

  async process(job: Job): Promise<void> {
    const payload = jobPayload(ParseJobDto, job);
    await this.runner.run(job, payload.attempt_id, () => this.parse(payload));
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(`job ${job?.id} failed: ${err.message}`);
  }

  private async parse(payload: ParseJob): Promise<void> {
    const pdf = await this.readPdf(payload);
    const { text, pages } = await this.pdfText.extract(pdf).catch((err: Error) => {
      throw new StageError('pdf_unreadable', `The PDF could not be parsed: ${err.message}`, false);
    });
    if (!text.trim()) {
      throw new StageError('no_text_layer', 'The PDF has no extractable text (scanned image?)', false);
    }

    const { sha256 } = await this.storage.writeAtomic(payload.text_path, Buffer.from(text, 'utf8'));
    await this.api.completeParse(payload.attempt_id, { text: { sha256, parser: PARSER, pages, chars: text.length } });
  }

  private async readPdf(payload: ParseJob): Promise<Buffer> {
    const pdf = await this.storage.read(payload.file.path).catch((err: Error) => {
      throw new StageError('file_missing', `original.pdf could not be read: ${err.message}`, false);
    });
    if (StorageService.sha256(pdf) !== payload.file.sha256) {
      throw new StageError('file_corrupted', 'original.pdf does not match its recorded sha256', false);
    }
    return pdf;
  }
}
