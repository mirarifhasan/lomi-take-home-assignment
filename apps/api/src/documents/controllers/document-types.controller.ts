import { Controller, Get } from '@nestjs/common';
import { type DocumentTypeView, FIELD_REGISTRY, type HandlerResult } from '@lomi/shared';

/** The field registry: which fields each document type has, with types and labels (drives the UI). */
@Controller({ path: 'document-types', version: '1' })
export class DocumentTypesController {
  @Get()
  list(): HandlerResult<DocumentTypeView[]> {
    const data = Object.entries(FIELD_REGISTRY).map(([type, fields]) => ({
      type: type as DocumentTypeView['type'],
      fields: fields.map(({ key, type: fieldType, label, description }) => ({ key, type: fieldType, label, description })),
    }));
    return { message: 'Document types', data };
  }
}
