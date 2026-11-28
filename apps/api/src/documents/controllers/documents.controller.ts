import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type {
  AttemptView,
  DocumentDetail,
  DocumentSummary,
  HandlerResult,
  ProgressView,
  RetryResult,
  UploadResult,
  VersionDetail,
} from '@lomi/shared';
import type { Response } from 'express';
import { StorageService } from '../../storage/storage.service.js';
import { MAX_UPLOAD_BYTES, PDF_MIME_TYPE } from '../constants/documents.constants.js';
import { CreateDocumentDto } from '../dto/create-document.dto.js';
import { DocumentsQueryService } from '../services/documents-query.service.js';
import { DocumentsService } from '../services/documents.service.js';
import type { UploadedPdf } from '../types/documents.types.js';

@Controller({ path: 'documents', version: '1' })
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly queries: DocumentsQueryService,
    private readonly storage: StorageService,
  ) {}

  /** multipart: type, title?, file. 400 not a PDF / bad type, 413 over 10 MB. */
  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async create(
    @Body() body: CreateDocumentDto,
    @UploadedFile() file: UploadedPdf | undefined,
  ): Promise<HandlerResult<UploadResult>> {
    const data = await this.documents.create(body, file);
    return { message: 'Document uploaded', data };
  }

  @Get()
  async list(): Promise<HandlerResult<DocumentSummary[]>> {
    const data = await this.queries.list();
    return { message: 'Documents', data };
  }

  @Get(':id')
  async detail(@Param('id') id: string): Promise<HandlerResult<DocumentDetail>> {
    const data = await this.queries.detail(id);
    return { message: 'Document', data };
  }

  @Get(':id/progress')
  async progress(@Param('id') id: string): Promise<HandlerResult<ProgressView>> {
    const data = await this.queries.progress(id);
    return { message: 'Review progress', data };
  }

  /** 202 a new version (supersedes in-flight ones) · 200 byte-identical to the current version. */
  @Post(':id/versions')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async addVersion(
    @Param('id') id: string,
    @UploadedFile() file: UploadedPdf | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<HandlerResult<UploadResult>> {
    const result = await this.documents.addVersion(id, file);
    if (result.duplicate) {
      res.status(HttpStatus.OK);
      return { message: 'Identical to the current version; nothing to do', data: result };
    }
    return { message: 'New version uploaded', data: result };
  }

  /** 409 unless the current version is failed. */
  @Post(':id/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  async retry(@Param('id') id: string): Promise<HandlerResult<RetryResult>> {
    const data = await this.documents.retry(id);
    return { message: 'Extraction retried', data };
  }

  @Get(':id/attempts')
  async attempts(@Param('id') id: string): Promise<HandlerResult<AttemptView[]>> {
    const data = await this.queries.attempts(id);
    return { message: 'Extraction attempts', data };
  }

  @Get(':id/versions/:n')
  async version(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<HandlerResult<VersionDetail>> {
    const data = await this.queries.version(id, n);
    return { message: 'Version', data };
  }

  /** The original PDF, streamed (not wrapped in the JSON envelope). */
  @Get(':id/versions/:n/file')
  async file(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<StreamableFile> {
    const file = await this.queries.file(id, n);
    return new StreamableFile(this.storage.createReadStream(file.path), {
      type: PDF_MIME_TYPE,
      length: file.size,
      disposition: `inline; filename="${encodeURIComponent(file.name)}"`,
    });
  }
}
