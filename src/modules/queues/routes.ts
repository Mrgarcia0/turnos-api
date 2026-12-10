import type { FastifyInstance } from 'fastify';
import { createQueueBodySchema, queueParamsSchema, updateQueueBodySchema } from './schemas.js';
import { QueueNotFoundError, createQueue, listQueues, updateQueue } from './service.js';

export async function registerQueueRoutes(app: FastifyInstance): Promise<void> {
  // Every route here requires a valid token; `request.user.businessId` is the
  // authenticated business, so a business can only ever touch its own queues.
  const authenticate = { preHandler: app.authenticate };

  app.post('/queues', authenticate, async (request, reply) => {
    const body = createQueueBodySchema.parse(request.body);
    const queue = await createQueue(request.user.businessId, body);

    return reply.code(201).send(queue);
  });

  app.get('/queues', authenticate, async (request, reply) => {
    const queues = await listQueues(request.user.businessId);

    return reply.send(queues);
  });

  app.patch('/queues/:id', authenticate, async (request, reply) => {
    const params = queueParamsSchema.parse(request.params);
    const body = updateQueueBodySchema.parse(request.body);
    const queue = await updateQueue(request.user.businessId, params.id, body);

    // Same response whether the queue is missing or owned by another business.
    if (!queue) {
      throw new QueueNotFoundError();
    }

    return reply.send(queue);
  });
}
