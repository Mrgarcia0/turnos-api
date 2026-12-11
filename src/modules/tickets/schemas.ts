import { z } from 'zod';
import { TicketStatus } from '../../generated/prisma/enums.js';

export const ticketStatusSchema = z
  .enum([TicketStatus.WAITING, TicketStatus.CALLED, TicketStatus.SERVED, TicketStatus.ABSENT])
  .meta({ description: 'Ticket status', examples: [TicketStatus.WAITING] });

export const createTicketBodySchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .meta({ description: 'Name of the customer taking a ticket', examples: ['Ana'] }),
});

export const queueIdParamsSchema = z.object({
  // No `examples` on purpose (see queueParamsSchema): a prefilled id would make
  // the user believe it is a real queue.
  queueId: z.uuid().meta({ description: 'Queue id, obtained when creating it with POST /queues' }),
});

export const ticketIdParamsSchema = z.object({
  id: z.uuid().meta({
    description: 'Ticket id, obtained when taking a ticket with POST /queues/:queueId/tickets',
  }),
});

export const listTicketsQuerySchema = z.object({
  status: ticketStatusSchema
    .optional()
    .meta({ description: 'Return only the tickets in this status' }),
});

// What the customer gets back right after taking a ticket.
export const ticketCreatedSchema = z.object({
  id: z
    .uuid()
    .meta({ description: 'Ticket id', examples: ['018f1f2e-1c3f-7c1a-9f2b-6b1d0a5c9e10'] }),
  number: z
    .number()
    .int()
    .meta({ description: 'Ticket number within the queue', examples: [12] }),
  status: ticketStatusSchema,
  position: z
    .number()
    .int()
    .meta({ description: 'How many waiting tickets are ahead', examples: [2] }),
});

// What anyone can query about a ticket from the public endpoint.
export const ticketViewSchema = z.object({
  number: z
    .number()
    .int()
    .meta({ description: 'Ticket number within the queue', examples: [12] }),
  status: ticketStatusSchema,
  queueName: z.string().meta({ description: 'Name of the queue', examples: ['Corte de pelo'] }),
  position: z
    .number()
    .int()
    .nullable()
    .meta({
      description: 'How many are ahead, or null once the ticket is not waiting',
      examples: [2],
    }),
});

// Full record the business sees: dates are serialized as ISO 8601.
export const ticketDetailSchema = z.object({
  id: z
    .uuid()
    .meta({ description: 'Ticket id', examples: ['018f1f2e-1c3f-7c1a-9f2b-6b1d0a5c9e10'] }),
  number: z
    .number()
    .int()
    .meta({ description: 'Ticket number within the queue', examples: [12] }),
  customerName: z.string().meta({ description: 'Name of the customer', examples: ['Ana'] }),
  status: ticketStatusSchema,
  takenAt: z.date().meta({
    description: 'When the ticket was taken (ISO 8601)',
    examples: ['2026-01-31T09:00:00.000Z'],
  }),
  calledAt: z
    .date()
    .nullable()
    .meta({
      description: 'When the ticket was called, or null',
      examples: ['2026-01-31T09:05:00.000Z'],
    }),
  finishedAt: z
    .date()
    .nullable()
    .meta({ description: 'When the ticket was served/absent, or null', examples: [null] }),
});

export type CreateTicketBody = z.infer<typeof createTicketBodySchema>;
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
