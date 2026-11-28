import { Module } from '@nestjs/common';
import { ExtractionModule } from '../extraction/extraction.module.js';
import { ValuesModule } from '../values/values.module.js';
import { DocumentTypesController } from './controllers/document-types.controller.js';
import { DocumentsController } from './controllers/documents.controller.js';
import { DocumentsQueryService } from './services/documents-query.service.js';
import { DocumentsService } from './services/documents.service.js';

/** Public document API: upload, versions (supersede), retry, reads. */
@Module({
  imports: [ExtractionModule, ValuesModule],
  controllers: [DocumentsController, DocumentTypesController],
  providers: [DocumentsService, DocumentsQueryService],
})
export class DocumentsModule {}
