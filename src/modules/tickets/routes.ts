import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { TicketStatus } from '../../generated/prisma/enums.js';
import {
  createTicketBodySchema,
  listTicketsQuerySchema,
  queueIdParamsSchema,
  ticketIdParamsSchema,
} from './schemas.js';
import {
  InvalidTicketStateError,
  QueueNotFoundError,
  QueuePausedError,
  TicketNotFoundError,
  callNextTicket,
  completeTicket,
  createTicket,
  getTicketById,
  listQueueTickets,
} from './service.js';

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

  // Everything below is for the business: the authenticated `businessId` scopes
  // every query, so a business can only see and move its own tickets.
  const authenticate = { preHandler: app.authenticate };

  app.get('/queues/:queueId/tickets', authenticate, async (request, reply) => {
    const params = queueIdParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ message: 'Invalid queue id', issues: params.error.issues });
    }

    const query = listTicketsQuerySchema.safeParse(request.query);

    if (!query.success) {
      return reply.code(400).send({ message: 'Invalid query', issues: query.error.issues });
    }

    const tickets = await listQueueTickets(
      request.user.businessId,
      params.data.queueId,
      query.data.status,
    );

    // Same 404 whether the queue is missing or owned by another business.
    if (!tickets) {
      return reply.code(404).send({ message: 'Queue not found' });
    }

    return reply.send(tickets);
  });

  app.post('/queues/:queueId/call-next', authenticate, async (request, reply) => {
    const params = queueIdParamsSchema.safeParse(request.params);

    if (!params.success) {
      return reply.code(400).send({ message: 'Invalid queue id', issues: params.error.issues });
    }

    try {
      const ticket = await callNextTicket(request.user.businessId, params.data.queueId);

      // Nobody is waiting, so there is no ticket to call.
      if (!ticket) {
        return reply.code(204).send();
      }

      return reply.send(ticket);
    } catch (error) {
      if (error instanceof QueueNotFoundError) {
        return reply.code(404).send({ message: error.message });
      }

      throw error;
    }
  });

  const completeTicketHandler =
    (nextStatus: typeof TicketStatus.SERVED | typeof TicketStatus.ABSENT) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const params = ticketIdParamsSchema.safeParse(request.params);

      if (!params.success) {
        return reply.code(400).send({ message: 'Invalid ticket id', issues: params.error.issues });
      }

      try {
        const ticket = await completeTicket(request.user.businessId, params.data.id, nextStatus);

        return reply.send(ticket);
      } catch (error) {
        if (error instanceof TicketNotFoundError) {
          return reply.code(404).send({ message: error.message });
        }

        if (error instanceof InvalidTicketStateError) {
          return reply.code(409).send({ message: error.message });
        }

        throw error;
      }
    };

  app.patch('/tickets/:id/serve', authenticate, completeTicketHandler(TicketStatus.SERVED));
  app.patch('/tickets/:id/absent', authenticate, completeTicketHandler(TicketStatus.ABSENT));
}
