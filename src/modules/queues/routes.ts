import type { FastifyInstance } from 'fastify';
import { createQueueBodySchema, queueParamsSchema, updateQueueBodySchema } from './schemas.js';
import { createQueue, listQueues, updateQueue } from './service.js';

export async function registerQueueRoutes(app: FastifyInstance): Promise<void> {
  // Every route here requires a valid token; `request.user.businessId` is the
  // authenticated business, so a business can only ever touch its own queues.
  const authenticate = { preHandler: app.authenticate };

  app.post('/queues', authenticate, async (request, reply) => {
    const body = createQueueBodySchema.safeParse(request.body);

    if (!body.success) {
      return reply.code(400).send({ message: 'Invalid request body', issues: body.error.issues });
    }

    const queue = await createQueue(request.user.businessId, body.data);

    return reply.code(201).send(queue);
  });

  app.get('/queues', authenticate, async (request, reply) => {
    const queues = await listQueues(request.user.businessId);

    return reply.send(queues);
  });

  app.patch('/queues/:id', authenticate, async (request, reply) => {
    const params = queueParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ message: 'Invalid queue id', issues: params.error.issues });
    }

    const body = updateQueueBodySchema.safeParse(request.body);

    if (!body.success) {
      return reply.code(400).send({ message: 'Invalid request body', issues: body.error.issues });
    }

    const queue = await updateQueue(request.user.businessId, params.data.id, body.data);

    // Same response whether the queue is missing or owned by another business.
    if (!queue) {
      return reply.code(404).send({ message: 'Queue not found' });
    }

    return reply.send(queue);
  });
}
