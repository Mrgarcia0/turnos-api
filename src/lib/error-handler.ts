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

type ErrorDetailExample = { path: string; message: string };

type ErrorResponseOptions = {
  // Label shown next to the status code in the docs (e.g. "Queue not found").
  description: string;
  // The code and message this route really answers with, so the documented
  // example matches what a client would actually receive.
  code: string;
  message: string;
  // Sample `details`; only 400 responses carry one.
  details?: ErrorDetailExample[];
};

// Shape of every error response, built per status and route. It is a factory
// rather than one shared object so each documented response shows its own
// description and a coherent example (a 404 shows QUEUE_NOT_FOUND, a 409 shows
// QUEUE_PAUSED, ...) instead of repeating a single generic sample everywhere.
// It also keeps the payload limited to exactly these fields.
export function errorResponseSchema(options: ErrorResponseOptions) {
  const { description, code, message, details } = options;

  return z
    .object({
      error: z.object({
        code: z
          .string()
          .meta({ description: 'Stable, machine-readable error code', examples: [code] }),
        message: z
          .string()
          .meta({ description: 'Human-readable explanation', examples: [message] }),
        details: z
          .array(
            z.object({
              path: z.string().meta({ description: 'Field that failed' }),
              message: z.string().meta({ description: 'Reason it failed' }),
            }),
          )
          .optional()
          .meta({
            description: 'Field-level problems; only present on 400 responses',
            ...(details && { examples: [details] }),
          }),
      }),
    })
    .meta({ description });
}

// 400 — the request failed the route schema. `field` is a real field of that
// route and `reason` mirrors the message Zod produces, so the example matches.
export const validationErrorResponse = (field: string, reason: string) =>
  errorResponseSchema({
    description: 'Validation error',
    code: 'VALIDATION_ERROR',
    message: 'Invalid request',
    details: [{ path: field, message: reason }],
  });

// 401 — the bearer token is missing or invalid.
export const unauthorizedResponse = errorResponseSchema({
  description: 'Unauthorized',
  code: 'UNAUTHORIZED',
  message: 'Unauthorized',
});

// 404 — the queue does not exist or belongs to another business.
export const queueNotFoundResponse = errorResponseSchema({
  description: 'Queue not found',
  code: 'QUEUE_NOT_FOUND',
  message: 'Queue not found',
});

// 404 — the ticket does not exist.
export const ticketNotFoundResponse = errorResponseSchema({
  description: 'Ticket not found',
  code: 'TICKET_NOT_FOUND',
  message: 'Ticket not found',
});

// 409 — the queue is paused and takes no new tickets.
export const queuePausedResponse = errorResponseSchema({
  description: 'Queue is paused',
  code: 'QUEUE_PAUSED',
  message: 'Queue is paused',
});

// 409 — the email already belongs to an account.
export const emailAlreadyInUseResponse = errorResponseSchema({
  description: 'Email already in use',
  code: 'EMAIL_ALREADY_IN_USE',
  message: 'Email is already registered',
});

// 409 — the ticket is not in a state that allows the change.
export const invalidTicketStateResponse = errorResponseSchema({
  description: 'Invalid ticket state',
  code: 'INVALID_TICKET_STATE',
  message: 'Only a called ticket can be completed',
});

// 429 — the client sent too many requests.
export const rateLimitedResponse = errorResponseSchema({
  description: 'Too many requests',
  code: 'RATE_LIMITED',
  message: 'Rate limit exceeded, retry in 1 minute',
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
