import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ApiError } from '@lomi/shared';
import type { Response } from 'express';

/**
 * Team convention error shape: { status, message: 'error', errors: string[], data: null }.
 * - HttpException (incl. ValidationPipe's BadRequest with a message array) -> its status + messages
 * - anything else -> 500 with a generic message, full error logged
 *
 * Deliberately ORM-agnostic: services translate *expected* Prisma outcomes into HttpExceptions
 * with domain messages (e.g. findUnique() === null -> NotFoundException('Document not found')).
 * Any Prisma error reaching this filter is unexpected (often a broken invariant, like the
 * extracted_values unique guard firing), so it must surface as a logged 500, not a tidy 409.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    // A handler that already streamed a reply and then failed: leave the sent response alone.
    if (response.headersSent) return;

    const { status, errors } = this.describe(exception);
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : String(exception));

    const body: ApiError = { status, message: 'error', errors, data: null };
    response.status(status).json(body);
  }

  private describe(exception: unknown): { status: number; errors: string[] } {
    if (exception instanceof HttpException) {
      const res = exception.getResponse();
      const message = typeof res === 'string' ? res : (res as { message?: unknown }).message;
      const errors = Array.isArray(message)
        ? message.map(String)
        : [typeof message === 'string' ? message : exception.message];
      return { status: exception.getStatus(), errors };
    }
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, errors: ['Failed to process the request'] };
  }
}
