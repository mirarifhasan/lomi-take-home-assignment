/**
 * Team response convention.
 * Controllers return { message, data }; the API's ResponseInterceptor adds `status`,
 * and its HttpExceptionFilter produces the error shape.
 */
export interface ApiSuccess<T> {
  status: number;
  message: string;
  data: T;
}

export interface ApiError {
  status: number;
  message: 'error';
  errors: string[];
  data: null;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiError;

/** What a controller handler returns before the interceptor wraps it. */
export interface HandlerResult<T> {
  message: string;
  data: T;
}

export function isApiError(body: unknown): body is ApiError {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as ApiError).message === 'error' &&
    Array.isArray((body as ApiError).errors)
  );
}

export interface HealthData {
  postgres: 'up' | 'down';
  redis: 'up' | 'down';
  storage: 'up' | 'down';
}
