import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '@lomi/shared';
import { HttpClientsModule } from '../common/http-clients/http-clients.module.js';
import { ParseProcessor } from './processors/parse.processor.js';
import { PdfTextService } from './services/pdf-text.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.parse }), HttpClientsModule],
  providers: [ParseProcessor, PdfTextService],
})
export class ParseModule {}
