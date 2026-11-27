import { CallHandler, ExecutionContext, NestInterceptor, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/**
 * Team convention: handlers return { message, data }; clients receive { status, message, data }.
 * `status` is read AFTER the handler so a status the handler set itself (e.g. 503 from /health,
 * or @HttpCode(202)) reaches the body.
 */
export class ResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const response = context.switchToHttp().getResponse<Response>();

    return next.handle().pipe(
      map((res) => {
        if (res == null) return res;
        // Binary downloads (the original PDF) must not be wrapped in JSON.
        if (res instanceof StreamableFile) return res;
        const { message, data } = res as { message?: string; data?: unknown };
        return { status: response.statusCode, message, data: data ?? null };
      }),
    );
  }
}
