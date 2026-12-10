import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { DEFAULT_RATE_LIMIT, type RateLimitRule } from '../../config/rate-limit.js';
import { TicketStatus } from '../../generated/prisma/enums.js';
import {
  createTicketBodySchema,
  listTicketsQuerySchema,
  queueIdParamsSchema,
  ticketIdParamsSchema,
} from './schemas.js';
import {
  callNextTicket,
  completeTicket,
  createTicket,
  getTicketById,
  listQueueTickets,
} from './service.js';

export async function registerTicketRoutes(
  app: FastifyInstance,
  createTicketLimit: RateLimitRule = DEFAULT_RATE_LIMIT.createTicket,
): Promise<void> {
  // Public: a customer takes a number without an account, so there is no
  // `preHandler` here on purpose. The tight limit keeps a single IP from
  // flooding a queue with tickets.
  app.post(
    '/queues/:queueId/tickets',
    { config: { rateLimit: createTicketLimit } },
    async (request, reply) => {
      const params = queueIdParamsSchema.parse(request.params);
      const body = createTicketBodySchema.parse(request.body);
      const ticket = await createTicket(params.queueId, body.customerName);

      return reply.code(201).send(ticket);
    },
  );

  app.get('/tickets/:id', async (request, reply) => {
    const params = ticketIdParamsSchema.parse(request.params);
    const ticket = await getTicketById(params.id);

    return reply.send(ticket);
  });

  // Everything below is for the business: the authenticated `businessId` scopes
  // every query, so a business can only see and move its own tickets.
  const authenticate = { preHandler: app.authenticate };

  app.get('/queues/:queueId/tickets', authenticate, async (request, reply) => {
    const params = queueIdParamsSchema.parse(request.params);
    const query = listTicketsQuerySchema.parse(request.query);
    // Same 404 whether the queue is missing or owned by another business: the
    // service raises QueueNotFoundError in both cases.
    const tickets = await listQueueTickets(request.user.businessId, params.queueId, query.status);

    return reply.send(tickets);
  });

  app.post('/queues/:queueId/call-next', authenticate, async (request, reply) => {
    const params = queueIdParamsSchema.parse(request.params);
    const ticket = await callNextTicket(request.user.businessId, params.queueId);

    // Nobody is waiting, so there is no ticket to call.
    if (!ticket) {
      return reply.code(204).send();
    }

    return reply.send(ticket);
  });

  const completeTicketHandler =
    (nextStatus: typeof TicketStatus.SERVED | typeof TicketStatus.ABSENT) =>
    async (request: FastifyRequest, reply: FastifyReply) => {
      const params = ticketIdParamsSchema.parse(request.params);
      const ticket = await completeTicket(request.user.businessId, params.id, nextStatus);

      return reply.send(ticket);
    };

  app.patch('/tickets/:id/serve', authenticate, completeTicketHandler(TicketStatus.SERVED));
  app.patch('/tickets/:id/absent', authenticate, completeTicketHandler(TicketStatus.ABSENT));
}
