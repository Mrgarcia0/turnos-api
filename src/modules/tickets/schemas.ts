import { z } from 'zod';
import { TicketStatus } from '../../generated/prisma/enums.js';

export const createTicketBodySchema = z.object({
  customerName: z.string().trim().min(1).max(50),
});

export const queueIdParamsSchema = z.object({
  queueId: z.uuid(),
});

export const ticketIdParamsSchema = z.object({
  id: z.uuid(),
});

export const listTicketsQuerySchema = z.object({
  status: z
    .enum([TicketStatus.WAITING, TicketStatus.CALLED, TicketStatus.SERVED, TicketStatus.ABSENT])
    .optional(),
});

export type CreateTicketBody = z.infer<typeof createTicketBodySchema>;
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
