import { Injectable } from '@nestjs/common';
import { CandidateStatus, FieldType, type JobField, type LlmCandidate } from '@lomi/shared';
import { validatePlain } from '@lomi/shared/dto';
import { StageError } from '../../common/errors/stage.errors.js';
import { SYSTEM_PROMPT, VALUE_FORMAT_HINTS } from '../constants/llm.constants.js';
import { LlmOutputDto, type LlmOutputFieldDto } from '../dto/llm-output.dto.js';
import type { BuiltPrompt, ExtractionRequest } from '../types/llm.types.js';

/**
 * Provider-independent prompt contract: what we ask (system + user + JSON schema) and how the
 * model's flat string output becomes the typed candidates the API validates.
 */
@Injectable()
export class PromptService {
  build(request: ExtractionRequest): BuiltPrompt {
    const fieldList = request.fields
      .map((f) => `- ${f.key} (${f.type}: ${VALUE_FORMAT_HINTS[f.type]}): ${f.description}`)
      .join('\n');
    // Document first, instructions last: the recommended order for long-context prompts.
    const user = [
      `<document type="${request.document_type}">`,
      request.text,
      '</document>',
      '',
      'Extract these fields from the document above:',
      fieldList,
    ].join('\n');
    return { system: SYSTEM_PROMPT, user, schema: this.outputSchema(request.fields) };
  }

  /**
   * Structured-output schema. No unions or optional properties (both count against the API's
   * schema-complexity limits): every property is a required string, "" meaning "not applicable".
   */
  outputSchema(fields: JobField[]): Record<string, unknown> {
    const text = (description: string) => ({ type: 'string', description });
    return {
      type: 'object',
      additionalProperties: false,
      required: ['fields'],
      properties: {
        fields: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['field', 'status', 'value', 'currency', 'evidence', 'reason'],
            properties: {
              field: { type: 'string', enum: fields.map((f) => f.key) },
              status: { type: 'string', enum: Object.values(CandidateStatus) },
              value: text('Normalized value in the format for the field type; "" if not_found.'),
              currency: text('ISO-4217 code for money fields; "" otherwise.'),
              evidence: text('Verbatim quote from the document; "" if not_found.'),
              reason: text('Why the field is not_found; "" if found.'),
            },
          },
        },
      },
    };
  }

  /** Parse + validate the model's JSON, then map it to typed candidates. Bad output is permanent. */
  parseOutput(json: string, fields: JobField[]): LlmCandidate[] {
    let output: LlmOutputDto;
    try {
      output = validatePlain(LlmOutputDto, JSON.parse(json));
    } catch (err) {
      throw new StageError('llm_bad_output', `The model output is not valid: ${(err as Error).message}`, false);
    }
    const types = new Map(fields.map((f) => [f.key, f.type]));
    return output.fields.map((item) => this.toCandidate(item, types.get(item.field)));
  }

  private toCandidate(item: LlmOutputFieldDto, type: FieldType | undefined): LlmCandidate {
    if (item.status === CandidateStatus.not_found) {
      return { field: item.field, status: item.status, value: null, evidence: null, reason: item.reason || null };
    }
    return {
      field: item.field,
      status: item.status,
      value: this.toValue(item, type),
      evidence: item.evidence || null,
      reason: null,
    };
  }

  /**
   * Shape only, no judgement: a value that doesn't fit (e.g. "about 12" for a number) is passed
   * through as-is, and the API turns it into an `invalid_format` gap.
   */
  private toValue(item: LlmOutputFieldDto, type: FieldType | undefined): unknown {
    const value = item.value.trim();
    switch (type) {
      case FieldType.money:
        return { amount: value, currency: item.currency.trim() || null };
      case FieldType.percent:
        return { value };
      case FieldType.number: {
        const n = Number(value);
        return value !== '' && Number.isFinite(n) ? n : value;
      }
      default:
        return value;
    }
  }
}
