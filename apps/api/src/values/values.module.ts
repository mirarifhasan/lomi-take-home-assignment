import { Module } from '@nestjs/common';
import { ValuesController } from './controllers/values.controller.js';
import { ReviewsService } from './services/reviews.service.js';
import { ValueViewService } from './services/value-view.service.js';

/** Extracted values: their API view, and human review (approve / correct). */
@Module({
  controllers: [ValuesController],
  providers: [ReviewsService, ValueViewService],
  exports: [ValueViewService],
})
export class ValuesModule {}
