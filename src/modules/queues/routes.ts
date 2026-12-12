import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { DEFAULT_RATE_LIMIT, type RateLimitRule } from '../../config/rate-limit.js';
import {
  queueNotFoundResponse,
  rateLimitedResponse,
  unauthorizedResponse,
  validationErrorResponse,
} from '../../lib/error-handler.js';
import {
  createQueueBodySchema,
  publicQueueViewSchema,
  queueIdParamsSchema,
  queueParamsSchema,
  queueSchema,
  queueWithWaitingCountSchema,
  updateQueueBodySchema,
} from './schemas.js';
import { createQueue, getPublicQueueView, listQueues, updateQueue } from './service.js';

export async function registerQueueRoutes(
  app: FastifyInstance,
  publicQueueLimit: RateLimitRule = DEFAULT_RATE_LIMIT.publicQueue,
): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  // The routes below require a valid token; `request.user.businessId` is the
  // authenticated business, so a business can only ever touch its own queues.
  const security = [{ bearerAuth: [] }];
  const authenticate = { preHandler: app.authenticate };

  routes.post(
    '/queues',
    {
      ...authenticate,
      schema: {
        operationId: 'createQueue',
        summary: 'Create a queue',
        description: 'Creates a queue owned by the authenticated business.',
        tags: ['queues'],
        security,
        body: createQueueBodySchema,
        response: {
          201: queueSchema.meta({ description: 'Queue created' }),
          400: validationErrorResponse('name', 'Too small: expected string to have >=1 characters'),
          401: unauthorizedResponse,
        },
      },
    },
    async (request, reply) => {
      const queue = await createQueue(request.user.businessId, request.body);

      return reply.code(201).send(queue);
    },
  );

  routes.get(
    '/queues',
    {
      ...authenticate,
      schema: {
        operationId: 'listQueues',
        summary: 'List your queues',
        description: 'Returns the queues of the authenticated business with their waiting counts.',
        tags: ['queues'],
        security,
        response: {
          200: queueWithWaitingCountSchema.array().meta({
            description: 'Queues with their waiting counts',
          }),
          401: unauthorizedResponse,
        },
      },
    },
    async (request, reply) => {
      const queues = await listQueues(request.user.businessId);

      return reply.send(queues);
    },
  );

  routes.patch(
    '/queues/:id',
    {
      ...authenticate,
      schema: {
        operationId: 'updateQueue',
        summary: 'Update a queue',
        description: 'Renames a queue and/or pauses it. The queue must belong to the business.',
        tags: ['queues'],
        security,
        params: queueParamsSchema,
        body: updateQueueBodySchema,
        response: {
          200: queueSchema.meta({ description: 'Queue updated' }),
          400: validationErrorResponse(
            'isPaused',
            'Invalid input: expected boolean, received string',
          ),
          401: unauthorizedResponse,
          404: queueNotFoundResponse,
        },
      },
    },
    async (request, reply) => {
      // Same response whether the queue is missing or owned by another business:
      // the service raises QueueNotFoundError in both cases.
      const queue = await updateQueue(request.user.businessId, request.params.id, request.body);

      return reply.send(queue);
    },
  );

  // Public: the landing page behind the QR code. No `preHandler` on purpose —
  // it shows just the queue name, the business name, the paused flag and how
  // many are waiting, so a customer can watch the line without an account.
  routes.get(
    '/queues/:queueId/public',
    {
      config: { rateLimit: publicQueueLimit },
      schema: {
        operationId: 'getPublicQueue',
        summary: 'Public queue status',
        description:
          'Public endpoint: shows a queue to the customer page the QR points to. Returns the queue and business names, whether the queue is paused, and how many are waiting — nothing else.',
        tags: ['queues'],
        params: queueIdParamsSchema,
        response: {
          200: publicQueueViewSchema.meta({ description: 'Public queue status' }),
          400: validationErrorResponse('queueId', 'Invalid UUID'),
          404: queueNotFoundResponse,
          429: rateLimitedResponse,
        },
      },
    },
    async (request, reply) => {
      const queue = await getPublicQueueView(request.params.queueId);

      return reply.send(queue);
    },
  );
}
