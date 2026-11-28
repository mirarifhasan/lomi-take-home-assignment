import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { HandlerResult, ReviewHistoryEntry, ValueView } from '@lomi/shared';
import { ReviewValueDto } from '../dto/review-value.dto.js';
import { ReviewsService } from '../services/reviews.service.js';

@Controller({ path: 'values', version: '1' })
export class ValuesController {
  constructor(private readonly reviews: ReviewsService) {}

  /** 409: stale expected_review_id, or not the active version. 422: invalid correction. */
  @Post(':id/review')
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReviewValueDto,
  ): Promise<HandlerResult<ValueView>> {
    const data = await this.reviews.review(id, body);
    return { message: 'Review recorded', data };
  }

  @Get(':id/reviews')
  async history(@Param('id', ParseUUIDPipe) id: string): Promise<HandlerResult<ReviewHistoryEntry[]>> {
    const data = await this.reviews.history(id);
    return { message: 'Review history', data };
  }
}
