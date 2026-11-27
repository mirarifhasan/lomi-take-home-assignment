import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LlmCandidate } from '@lomi/shared';

/** Parsed text exactly as the worker produces it (unpdf 2.2.3, merged pages). */
export function parsedText(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../fixtures/parsed/${name}.txt`, import.meta.url)), 'utf8');
}

export const found = (field: string, value: unknown, evidence: string): LlmCandidate => ({
  field,
  status: 'found',
  value,
  evidence,
  reason: null,
});

export const notFound = (field: string, reason: string): LlmCandidate => ({
  field,
  status: 'not_found',
  value: null,
  evidence: null,
  reason,
});
