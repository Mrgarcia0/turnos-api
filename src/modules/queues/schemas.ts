import { z } from 'zod';

// Trimmed first, then validated, so "  Corte  " counts as "Corte" and a
// whitespace-only name is rejected.
const queueNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .meta({ description: 'Queue name, up to 50 characters', examples: ['Corte de pelo'] });

export const createQueueBodySchema = z.object({
  name: queueNameSchema,
});

export const updateQueueBodySchema = z
  .object({
    name: queueNameSchema,
    isPaused: z
      .boolean()
      .meta({ description: 'Whether the queue stops handing out new tickets', examples: [true] }),
  })
  .partial()
  // An empty PATCH would be a silent no-op, so require at least one field.
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update',
  });

export const queueParamsSchema = z.object({
  // No `examples` on purpose: a path param example would be prefilled in the
  // Swagger UI, and a made-up id only leads to a confusing 404.
  id: z.uuid().meta({ description: 'Queue id, obtained when creating it with POST /queues' }),
});

// Same idea as queueParamsSchema, for the public route whose path uses the
// `:queueId` name.
export const queueIdParamsSchema = z.object({
  queueId: z.uuid().meta({ description: 'Queue id, obtained when creating it with POST /queues' }),
});

export const queueSchema = z.object({
  id: z
    .uuid()
    .meta({ description: 'Queue id', examples: ['018f1f2e-1c3f-7c1a-9f2b-6b1d0a5c9e10'] }),
  name: z.string().meta({ description: 'Queue name', examples: ['Corte de pelo'] }),
  isPaused: z.boolean().meta({ description: 'Whether the queue is paused', examples: [false] }),
  createdAt: z.date().meta({
    description: 'Creation timestamp (ISO 8601)',
    examples: ['2026-01-31T09:00:00.000Z'],
  }),
});

export const queueWithWaitingCountSchema = queueSchema.extend({
  waitingCount: z
    .number()
    .int()
    .meta({ description: 'Tickets still waiting in this queue', examples: [3] }),
});

// What the public page (the one the QR points to) is allowed to show. It
// deliberately exposes nothing private: no business id or email, no ticket
// data. The serializer trims the response to exactly these fields.
export const publicQueueViewSchema = z.object({
  name: z.string().meta({ description: 'Queue name', examples: ['Corte de pelo'] }),
  businessName: z
    .string()
    .meta({ description: 'Name of the business that owns the queue', examples: ['Barberia Ana'] }),
  isPaused: z.boolean().meta({ description: 'Whether the queue is paused', examples: [false] }),
  waitingCount: z
    .number()
    .int()
    .meta({ description: 'Tickets still waiting in this queue', examples: [3] }),
});

export type CreateQueueBody = z.infer<typeof createQueueBodySchema>;
export type UpdateQueueBody = z.infer<typeof updateQueueBodySchema>;
