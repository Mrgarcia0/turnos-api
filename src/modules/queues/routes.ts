import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  queueNotFoundResponse,
  unauthorizedResponse,
  validationErrorResponse,
} from '../../lib/error-handler.js';
import {
  createQueueBodySchema,
  queueParamsSchema,
  queueSchema,
  queueWithWaitingCountSchema,
  updateQueueBodySchema,
} from './schemas.js';
import { createQueue, listQueues, updateQueue } from './service.js';

export async function registerQueueRoutes(app: FastifyInstance): Promise<void> {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  // Every route here requires a valid token; `request.user.businessId` is the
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
}
