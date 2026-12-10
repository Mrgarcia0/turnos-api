import type { FastifyError, FastifyInstance, FastifySchemaValidationError } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError, type ErrorDetail } from './errors.js';

type ErrorBody = {
  error: {
    code: string;
    message: string;
    details?: ErrorDetail[];
  };
};

// Shape of every error response. It is exported so each route can both document
// it and, more importantly, keep its payload limited to exactly these fields.
export const errorResponseSchema = z.object({
  error: z.object({
    code: z
      .string()
      .meta({ description: 'Stable, machine-readable error code', examples: ['QUEUE_NOT_FOUND'] }),
    message: z
      .string()
      .meta({ description: 'Human-readable explanation', examples: ['Queue not found'] }),
    details: z
      .array(
        z.object({
          path: z.string().meta({ description: 'Field that failed', examples: ['email'] }),
          message: z
            .string()
            .meta({ description: 'Reason it failed', examples: ['Invalid email'] }),
        }),
      )
      .optional()
      .meta({ description: 'Field-level problems; only present on 400 responses' }),
  }),
});

// The Zod type provider reports a rejected request as a list of Fastify
// validation errors; each one names the offending field and the reason. Every
// entry becomes a { path, message } pair, so a 400 tells the client exactly
// which field failed and why.
function toValidationDetails(issues: FastifySchemaValidationError[]): ErrorDetail[] {
  return issues.map((issue) => ({
    path: issue.instancePath.replace(/^\//, '').replace(/\//g, '.'),
    message: issue.message ?? 'Invalid value',
  }));
}

// Registers the two handlers that own the shape of every error response:
// a single { error: { code, message } } envelope, nothing else.
export function registerErrorHandler(app: FastifyInstance): void {
  // Unknown routes are errors too, so they must share the envelope instead of
  // falling back to Fastify's default { statusCode, error, message }.
  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `Route ${request.method} ${request.url} not found`,
      },
    });
  });

  app.setErrorHandler((error, request, reply) => {
    // Domain errors already know their status and code.
    if (error instanceof AppError) {
      const body: ErrorBody = {
        error: { code: error.code, message: error.message },
      };

      if (error.details) {
        body.error.details = error.details;
      }

      reply.code(error.statusCode).send(body);
      return;
    }

    // A request rejected by its route schema: the Zod type provider hands us the
    // offending fields, so we answer with the shared 400 envelope.
    if (hasZodFastifySchemaValidationErrors(error)) {
      reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request',
          details: toValidationDetails(error.validation),
        },
      });
      return;
    }

    // Errors Fastify raises before our handlers run (malformed JSON, unsupported
    // content type, ...) already carry a 4xx status.
    const fastifyError = error as FastifyError;

    // @fastify/rate-limit throws a 429 with its own error shape; translate it
    // into the shared envelope and a stable RATE_LIMITED code.
    if (fastifyError.statusCode === 429) {
      reply.code(429).send({
        error: { code: 'RATE_LIMITED', message: fastifyError.message },
      });
      return;
    }

    if (
      typeof fastifyError.statusCode === 'number' &&
      fastifyError.statusCode >= 400 &&
      fastifyError.statusCode < 500
    ) {
      reply.code(fastifyError.statusCode).send({
        error: {
          code: fastifyError.code ?? 'BAD_REQUEST',
          message: fastifyError.message,
        },
      });
      return;
    }

    // Anything else is a bug: log the real error (with its stack) and answer
    // with a generic message so no internal detail leaks to the client.
    request.log.error({ err: error }, 'Unhandled error');
    reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
  });
}
