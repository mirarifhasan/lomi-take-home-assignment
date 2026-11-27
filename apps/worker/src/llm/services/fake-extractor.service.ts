import { Injectable } from '@nestjs/common';
import { CandidateStatus, FieldType, type JobField, type LlmCandidate } from '@lomi/shared';
import type { ExtractionRequest, ExtractionResult, Extractor } from '../types/llm.types.js';

/**
 * LLM_PROVIDER=fake: a deterministic, offline stand-in so the pipeline runs without an API key.
 * Not an extractor worth judging. For each field it looks for a line labelled with the field
 * key's words ("due_date" -> "Due Date: …") and takes what follows the colon; anything else
 * is not_found. Its output goes through exactly the same API validation as Claude's.
 */
@Injectable()
export class FakeExtractor implements Extractor {
  private static readonly CURRENCY_BY_SYMBOL: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP' };

  extract(request: ExtractionRequest): Promise<ExtractionResult> {
    const lines = request.text.split('\n').map((line) => line.trim());
    const candidates = request.fields.map((field) => this.extractField(field, lines));
    return Promise.resolve({
      prompt: { provider: 'fake', prompt_version: request.prompt_version, fields: request.fields },
      response: { candidates },
      meta: { provider: 'fake', model: 'fake' },
      candidates,
    });
  }

  private extractField(field: JobField, lines: string[]): LlmCandidate {
    const label = field.key.split('_').join('\\s+');
    const pattern = new RegExp(`^${label}\\s*:\\s*(.+)$`, 'i');
    for (const line of lines) {
      const match = pattern.exec(line);
      const value = match?.[1] && this.toValue(field.type, match[1].trim());
      if (value !== undefined && value !== null) {
        return { field: field.key, status: CandidateStatus.found, value, evidence: line, reason: null };
      }
    }
    return {
      field: field.key,
      status: CandidateStatus.not_found,
      value: null,
      evidence: null,
      reason: `fake extractor: no line labelled "${field.key.split('_').join(' ')}:"`,
    };
  }

  private toValue(type: FieldType, raw: string): unknown {
    switch (type) {
      case FieldType.date: {
        const iso = /\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
        if (iso) return iso;
        const parsed = new Date(`${raw} UTC`);
        return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
      }
      case FieldType.money: {
        const match = /([$€£])?\s*(\d[\d,]*(?:\.\d+)?)/.exec(raw);
        if (!match?.[2]) return null;
        const currency = match[1] ? FakeExtractor.CURRENCY_BY_SYMBOL[match[1]] : undefined;
        return { amount: match[2].replaceAll(',', ''), currency: currency ?? null };
      }
      case FieldType.percent: {
        const value = /(-?\d+(?:\.\d+)?)\s*%/.exec(raw)?.[1];
        return value === undefined ? null : { value };
      }
      case FieldType.number: {
        const value = /-?\d+(?:\.\d+)?/.exec(raw)?.[0];
        return value === undefined ? null : Number(value);
      }
      default:
        return raw;
    }
  }
}
