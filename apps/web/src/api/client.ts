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

/** fetch against /api, unwrapping the team envelope: resolves to `data`, throws ApiRequestError. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  const body: unknown = await res.json().catch(() => null);

  if (!res.ok || isApiError(body)) {
    const errors = isApiError(body) ? body.errors : [`Request failed (${res.status})`];
    throw new ApiRequestError(res.status, errors);
  }
  return (body as ApiSuccess<T>).data;
}
