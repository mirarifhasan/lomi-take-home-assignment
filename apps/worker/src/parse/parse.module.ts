import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '@lomi/shared';
import { ParseProcessor } from './parse.processor.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.parse })],
  providers: [ParseProcessor],
})
export class ParseModule {}
