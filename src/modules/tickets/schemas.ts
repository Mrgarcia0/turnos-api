import { z } from 'zod';

export const createTicketBodySchema = z.object({
  customerName: z.string().trim().min(1).max(50),
});

export const queueIdParamsSchema = z.object({
  queueId: z.uuid(),
});

export const ticketIdParamsSchema = z.object({
  id: z.uuid(),
});

export type CreateTicketBody = z.infer<typeof createTicketBodySchema>;
