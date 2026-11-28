import { DocumentType } from '@lomi/shared';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Multipart fields of POST /documents (the PDF itself is the `file` part). */
export class CreateDocumentDto {
  @IsEnum(DocumentType)
  type: DocumentType;

  /** Defaults to the file name without its extension. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;
}
