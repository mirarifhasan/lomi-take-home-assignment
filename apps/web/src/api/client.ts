import { isApiError, type ApiSuccess } from '@lomi/shared';

/** Error carrying the envelope's status + errors[]. UI branches on `status` (409 => refetch). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly errors: string[],
  ) {
    super(errors[0] ?? `Request failed (${status})`);
    this.name = 'ApiRequestError';
  }
}

/**
 * fetch against /api (the dev/preview proxy strips it). Paths carry their own API version
 * (`/v1/documents`), since endpoints are versioned independently. Unwraps the team envelope: resolves to `data`, throws ApiRequestError. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiRequestError(0, ['The API is unreachable']);
  }
  const body: unknown = await res.json().catch(() => null);

  if (!res.ok || isApiError(body)) {
    const errors = isApiError(body) ? body.errors : [`Request failed (${res.status})`];
    throw new ApiRequestError(res.status, errors);
  }
  return (body as ApiSuccess<T>).data;
}

export function postJson<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

/** Multipart POST (uploads). The browser sets the multipart boundary itself. */
export function postForm<T>(path: string, form: FormData): Promise<T> {
  return api<T>(path, { method: 'POST', body: form });
}

/** URL of a version's original PDF (streamed, not enveloped). */
export function pdfUrl(documentId: string, versionNo: number): string {
  return `/api/v1/documents/${encodeURIComponent(documentId)}/versions/${versionNo}/file`;
}
