import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsIn, IsString, IsUUID, Matches, MinLength, ValidateNested } from 'class-validator';
import { DOCUMENT_TYPES, FIELD_TYPES, type DocumentType, type FieldType } from '../fields.js';
import type { JobField, LlmJob, ParseJob, StoredFile } from '../queues.js';

// `implements` keeps these classes and the plain interfaces in queues.ts from drifting apart.

export class StoredFileDto implements StoredFile {
  @IsString()
  @MinLength(1)
  path: string;

  @Matches(/^[a-f0-9]{64}$/, { message: 'sha256 must be 64 lowercase hex chars' })
  sha256: string;
}

export class ParseJobDto implements ParseJob {
  @IsUUID()
  attempt_id: string;

  @IsString()
  @MinLength(1)
  document_id: string;

  @IsUUID()
  version_id: string;

  @ValidateNested()
  @Type(() => StoredFileDto)
  file: StoredFileDto;

  @IsString()
  @MinLength(1)
  text_path: string;
}

export class JobFieldDto implements JobField {
  @IsString()
  key: string;

  @IsIn(FIELD_TYPES)
  type: FieldType;

  @IsString()
  description: string;
}

export class LlmJobDto implements LlmJob {
  @IsUUID()
  attempt_id: string;

  @IsString()
  @MinLength(1)
  document_id: string;

  @IsUUID()
  version_id: string;

  @IsIn(DOCUMENT_TYPES)
  document_type: DocumentType;

  @ValidateNested()
  @Type(() => StoredFileDto)
  text: StoredFileDto;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => JobFieldDto)
  fields: JobFieldDto[];

  @IsString()
  @MinLength(1)
  prompt_version: string;
}
