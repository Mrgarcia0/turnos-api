import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DEFAULT_RATE_LIMIT, type RateLimitRule } from '../../config/rate-limit.js';
import { TicketStatus } from '../../generated/prisma/enums.js';
import { errorResponseSchema } from '../../lib/error-handler.js';
import {
  createTicketBodySchema,
  listTicketsQuerySchema,
  queueIdParamsSchema,
  ticketCreatedSchema,
  ticketDetailSchema,
  ticketIdParamsSchema,
  ticketViewSchema,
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
  const routes = app.withTypeProvider<ZodTypeProvider>();

  const security = [{ bearerAuth: [] }];
  const authenticate = { preHandler: app.authenticate };

  // Responses shared by the routes that return a full ticket.
  const ticketDetailResponses = {
    200: ticketDetailSchema,
    400: errorResponseSchema,
    401: errorResponseSchema,
    404: errorResponseSchema,
    409: errorResponseSchema,
  };

  // Public: a customer takes a number without an account, so there is no
  // `preHandler` here on purpose. The tight limit keeps a single IP from
  // flooding a queue with tickets.
  routes.post(
    '/queues/:queueId/tickets',
    {
      config: { rateLimit: createTicketLimit },
      schema: {
        operationId: 'takeTicket',
        summary: 'Take a ticket',
        description: 'Public endpoint: a customer takes the next number in the queue.',
        tags: ['tickets'],
        params: queueIdParamsSchema,
        body: createTicketBodySchema,
        response: {
          201: ticketCreatedSchema,
          400: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
          429: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const ticket = await createTicket(request.params.queueId, request.body.customerName);

      return reply.code(201).send(ticket);
    },
  );

  routes.get(
    '/tickets/:id',
    {
      schema: {
        operationId: 'getTicket',
        summary: 'Check a ticket',
        description: 'Public endpoint: returns the number, status and position of a ticket.',
        tags: ['tickets'],
        params: ticketIdParamsSchema,
        response: {
          200: ticketViewSchema,
          400: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const ticket = await getTicketById(request.params.id);

      return reply.send(ticket);
    },
  );

  routes.get(
    '/queues/:queueId/tickets',
    {
      ...authenticate,
      schema: {
        operationId: 'listQueueTickets',
        summary: 'List a queue tickets',
        description: 'Returns the tickets of a queue owned by the business, oldest first.',
        tags: ['tickets'],
        security,
        params: queueIdParamsSchema,
        querystring: listTicketsQuerySchema,
        response: {
          200: ticketDetailSchema.array(),
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      // Same 404 whether the queue is missing or owned by another business: the
      // service raises QueueNotFoundError in both cases.
      const tickets = await listQueueTickets(
        request.user.businessId,
        request.params.queueId,
        request.query.status,
      );

      return reply.send(tickets);
    },
  );

  routes.post(
    '/queues/:queueId/call-next',
    {
      ...authenticate,
      schema: {
        operationId: 'callNextTicket',
        summary: 'Call the next customer',
        description: 'Marks the oldest waiting ticket as called. Returns 204 when nobody waits.',
        tags: ['tickets'],
        security,
        params: queueIdParamsSchema,
        response: {
          200: ticketDetailSchema,
          204: z.undefined().meta({ description: 'Nobody is waiting' }),
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const ticket = await callNextTicket(request.user.businessId, request.params.queueId);

      // Nobody is waiting, so there is no ticket to call.
      if (!ticket) {
        return reply.code(204).send();
      }

      return reply.send(ticket);
    },
  );

  routes.patch(
    '/tickets/:id/serve',
    {
      ...authenticate,
      schema: {
        operationId: 'serveTicket',
        summary: 'Mark a ticket as served',
        description: 'Completes a called ticket as served.',
        tags: ['tickets'],
        security,
        params: ticketIdParamsSchema,
        response: ticketDetailResponses,
      },
    },
    async (request, reply) => {
      const ticket = await completeTicket(
        request.user.businessId,
        request.params.id,
        TicketStatus.SERVED,
      );

      return reply.send(ticket);
    },
  );

  routes.patch(
    '/tickets/:id/absent',
    {
      ...authenticate,
      schema: {
        operationId: 'markTicketAbsent',
        summary: 'Mark a ticket as absent',
        description: 'Completes a called ticket as absent.',
        tags: ['tickets'],
        security,
        params: ticketIdParamsSchema,
        response: ticketDetailResponses,
      },
    },
    async (request, reply) => {
      const ticket = await completeTicket(
        request.user.businessId,
        request.params.id,
        TicketStatus.ABSENT,
      );

      return reply.send(ticket);
    },
  );
}
