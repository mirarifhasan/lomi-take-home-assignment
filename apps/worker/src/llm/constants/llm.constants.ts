import type { FieldType } from '@lomi/shared';

/** DI token for the active Extractor (Anthropic or fake, chosen by LLM_PROVIDER). */
export const EXTRACTOR = Symbol('EXTRACTOR');

/**
 * Extraction from a short document is a lookup task, not deep reasoning: low effort keeps it
 * fast and cheap. Thinking is always on for Claude Opus 5.5; effort is the only control.
 */
export const LLM_EFFORT = 'low' as const;

/** Thinking + a handful of fields fit easily; streaming is used so long responses never time out. */
export const LLM_MAX_TOKENS = 16_000;

/** Per request. The SDK retries 429/5xx/connection errors twice itself before BullMQ's retries. */
export const LLM_TIMEOUT_MS = 5 * 60_000;
export const LLM_SDK_MAX_RETRIES = 2;

export const SYSTEM_PROMPT = `You extract fields from the text of a business document so a human can review them.

Rules:
- Use only the document text. Never infer, compute, or guess a value the document does not state.
- Return exactly one entry for every requested field, in the requested order.
- evidence: copy, character for character, the shortest complete line or clause of the document that contains both the field's label and its value. It must be one contiguous span of the text: do not paraphrase, fix typos, reformat numbers, or join separate lines.
- If several candidates exist, choose the one that matches the field description (for example the total due, not a subtotal).
- If the document does not state the field: status "not_found", value "", evidence "", currency "", and a short reason.
- When found: reason "".
- value formats by field type:
  - string: as written in the document.
  - date: YYYY-MM-DD.
  - money: the amount as a plain decimal without symbols or thousands separators (e.g. "5230.29"); put the ISO-4217 currency code in currency ("USD" for a $ amount), or "" if no currency is shown.
  - percent: percentage points as a plain decimal (e.g. "4.2" for 4.2%).
  - number: a plain decimal (e.g. "12").
- currency: "" for every field that is not money.`;

/** Per field type, appended to the field list so the format sits next to each field. */
export const VALUE_FORMAT_HINTS: Record<FieldType, string> = {
  string: 'text as written',
  date: 'YYYY-MM-DD',
  money: 'plain decimal amount + ISO-4217 currency',
  percent: 'percentage points as a plain decimal',
  number: 'plain decimal',
};
