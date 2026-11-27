import { Type } from 'class-transformer';
import { IsArray, IsEnum, IsString, ValidateNested } from 'class-validator';
import { CandidateStatus } from '@lomi/shared';

/**
 * The model's structured output (schema: PromptService.outputSchema). Every property is a
 * required string with "" for "not applicable", which keeps the JSON schema free of unions.
 * Validated here so a malformed response becomes a visible `llm_bad_output` failure; whether a
 * value is *true* is decided by the API against the document text.
 */
export class LlmOutputFieldDto {
  @IsString()
  field: string;

  @IsEnum(CandidateStatus)
  status: CandidateStatus;

  @IsString()
  value: string;

  @IsString()
  currency: string;

  @IsString()
  evidence: string;

  @IsString()
  reason: string;
}

export class LlmOutputDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LlmOutputFieldDto)
  fields: LlmOutputFieldDto[];
}
