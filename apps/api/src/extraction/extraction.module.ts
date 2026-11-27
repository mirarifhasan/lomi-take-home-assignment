import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '@lomi/shared';
import { InternalAttemptsController } from './controllers/internal-attempts.controller.js';
import { AttemptsService } from './services/attempts.service.js';
import { DispatcherService } from './services/dispatcher.service.js';
import { FinalizeService } from './services/finalize.service.js';
import { ReconcilerService } from './services/reconciler.service.js';

/** Extraction coordination: Postgres is the truth, BullMQ delivers work, the worker reports back. */
@Module({
  // The API only produces jobs (and inspects them in the reconciler); the worker consumes.
  imports: [BullModule.registerQueue({ name: QUEUES.parse }, { name: QUEUES.llm })],
  controllers: [InternalAttemptsController],
  providers: [DispatcherService, AttemptsService, FinalizeService, ReconcilerService],
  exports: [DispatcherService, AttemptsService],
})
export class ExtractionModule {}
