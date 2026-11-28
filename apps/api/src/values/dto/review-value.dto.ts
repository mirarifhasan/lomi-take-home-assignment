import { type FieldValue, ReviewAction, type ReviewValueBody } from '@lomi/shared';
import { Allow, IsEnum, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export class ReviewValueDto implements ReviewValueBody {
  @IsEnum(ReviewAction)
  action: ReviewAction;

  /** Shape depends on the field type, so it is validated in the service (422 when wrong). */
  @Allow()
  value?: FieldValue;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  /** Required key: null when the client saw no review, else that review's id. */
  @ValidateIf((body: ReviewValueDto) => body.expected_review_id !== null)
  @IsUUID('all', { message: 'expected_review_id must be the current review id, or null' })
  expected_review_id: string | null;
}
