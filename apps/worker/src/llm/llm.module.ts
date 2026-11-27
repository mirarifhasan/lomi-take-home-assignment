import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '@lomi/shared';
import { LlmProcessor } from './llm.processor.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.llm })],
  providers: [LlmProcessor],
})
export class LlmModule {}
