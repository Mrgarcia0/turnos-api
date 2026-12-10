import { z } from 'zod';

// Trimmed first, then validated, so "  Corte  " counts as "Corte" and a
// whitespace-only name is rejected.
const queueNameSchema = z.string().trim().min(1).max(50);

export const createQueueBodySchema = z.object({
  name: queueNameSchema,
});

export const updateQueueBodySchema = z
  .object({
    name: queueNameSchema,
    isPaused: z.boolean(),
  })
  .partial()
  // An empty PATCH would be a silent no-op, so require at least one field.
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update',
  });

export const queueParamsSchema = z.object({
  id: z.uuid(),
});

export type CreateQueueBody = z.infer<typeof createQueueBodySchema>;
export type UpdateQueueBody = z.infer<typeof updateQueueBodySchema>;
