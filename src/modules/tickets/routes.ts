import type { FastifyInstance } from 'fastify';
import {
  createTicketBodySchema,
  queueIdParamsSchema,
  ticketIdParamsSchema,
} from './schemas.js';
import { QueueNotFoundError, QueuePausedError, createTicket, getTicketById } from './service.js';

export async function registerTicketRoutes(app: FastifyInstance): Promise<void> {
  // Public: a customer takes a number without an account, so there is no
  // `preHandler` here on purpose.
  app.post('/queues/:queueId/tickets', async (request, reply) => {
    const params = queueIdParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ message: 'Invalid queue id', issues: params.error.issues });
    }

    const body = createTicketBodySchema.safeParse(request.body);

    if (!body.success) {
      return reply.code(400).send({ message: 'Invalid request body', issues: body.error.issues });
    }

    try {
      const ticket = await createTicket(params.data.queueId, body.data.customerName);

      return reply.code(201).send(ticket);
    } catch (error) {
      if (error instanceof QueueNotFoundError) {
        return reply.code(404).send({ message: error.message });
      }

      if (error instanceof QueuePausedError) {
        return reply.code(409).send({ message: error.message });
      }

      throw error;
    }
  });

  app.get('/tickets/:id', async (request, reply) => {
    const params = ticketIdParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ message: 'Invalid ticket id', issues: params.error.issues });
    }

    const ticket = await getTicketById(params.data.id);

    if (!ticket) {
      return reply.code(404).send({ message: 'Ticket not found' });
    }

    return reply.send(ticket);
  });
}
