import { Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type {
  AttemptErrorInfo,
  CompleteLlmBody,
  CompleteParseBody,
  FailAttemptBody,
  ParsedTextInfo,
  StartAttemptBody,
} from '../callbacks.js';
import { CandidateStatus, type LlmCandidate } from '../values.js';

export class StartAttemptDto implements StartAttemptBody {
  @IsInt()
  @Min(1)
  try: number;
}

export class ParsedTextInfoDto implements ParsedTextInfo {
  @Matches(/^[a-f0-9]{64}$/, { message: 'sha256 must be 64 lowercase hex chars' })
  sha256: string;

  @IsString()
  @MinLength(1)
  parser: string;

  @IsInt()
  @Min(0)
  pages: number;

  @IsInt()
  @Min(0)
  chars: number;
}

export class CompleteParseDto implements CompleteParseBody {
  @ValidateNested()
  @Type(() => ParsedTextInfoDto)
  text: ParsedTextInfoDto;
}

export class LlmCandidateDto implements LlmCandidate {
  @IsString()
  field: string;

  @IsEnum(CandidateStatus)
  status: CandidateStatus;

  /** Shape depends on the field type; validated by the API's domain rules, not here. */
  @Allow()
  value: unknown;

  @IsOptional()
  @IsString()
  evidence: string | null;

  @IsOptional()
  @IsString()
  reason: string | null;
}

export class CompleteLlmDto implements CompleteLlmBody {
  @IsObject()
  prompt: Record<string, unknown>;

  @IsObject()
  response: Record<string, unknown>;

  @IsObject()
  meta: Record<string, unknown>;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LlmCandidateDto)
  candidates: LlmCandidateDto[];
}

export class AttemptErrorDto implements AttemptErrorInfo {
  @IsString()
  @MinLength(1)
  code: string;

  @IsString()
  message: string;
}

export class FailAttemptDto implements FailAttemptBody {
  @ValidateNested()
  @Type(() => AttemptErrorDto)
  error: AttemptErrorDto;

  @IsBoolean()
  retryable: boolean;

  @IsBoolean()
  final: boolean;

  @IsOptional()
  @IsObject()
  prompt?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  response?: Record<string, unknown>;
}
