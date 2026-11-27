import type { DocumentType, JobField, LlmCandidate } from '@lomi/shared';

export interface ExtractionRequest {
  document_type: DocumentType;
  fields: JobField[];
  /** This version's parsed.txt, already verified against its sha256. */
  text: string;
  prompt_version: string;
}

/** Everything the API stores for one extraction: what was asked, what came back, and the candidates. */
export interface ExtractionResult {
  prompt: Record<string, unknown>;
  response: Record<string, unknown>;
  meta: Record<string, unknown>;
  candidates: LlmCandidate[];
}

/** One implementation per LLM_PROVIDER; injected through the EXTRACTOR token. */
export interface Extractor {
  extract(request: ExtractionRequest): Promise<ExtractionResult>;
}

/** The prompt pieces sent to the model (and stored with the attempt). */
export interface BuiltPrompt {
  system: string;
  user: string;
  schema: Record<string, unknown>;
}
