import {
  BadRequestException,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
  type PipeTransform,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError, type ZodTypeAny, type z } from 'zod';

/** Error shape that never echoes submitted values (they may be personal data). */
function issuesOf(err: ZodError) {
  return err.issues.slice(0, 50).map((i) => ({ path: i.path.join('.'), code: i.code }));
}

export class ZodPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.infer<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.infer<S> {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) throw new BadRequestException({ error: 'invalid_request', issues: issuesOf(parsed.error) });
    return parsed.data;
  }
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('ErrorFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const reply = http.getResponse<FastifyReply>();
    const req = http.getRequest<FastifyRequest>();

    if (exception instanceof ZodError) {
      void reply.status(HttpStatus.BAD_REQUEST).send({ error: 'invalid_request', issues: issuesOf(exception) });
      return;
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const status = exception.getStatus();
      void reply.status(status).send(typeof body === 'object' ? body : { error: String(body) });
      return;
    }
    // Fastify errors carrying a status code (e.g. body too large, rate limit).
    const statusCode = (exception as { statusCode?: number })?.statusCode;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      void reply.status(statusCode).send({ error: statusCode === 429 ? 'rate_limited' : 'bad_request' });
      return;
    }
    // Unknown: log type + stack (no request body), return a generic message with the request id.
    this.logger.error(`unhandled ${(exception as Error)?.name ?? 'error'} req=${req.id}`, (exception as Error)?.stack);
    void reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send({ error: 'internal_error', requestId: req.id });
  }
}
