import { z } from 'zod';

// Normalize first (trim + lowercase) and only then validate the email format,
// so "Ana@Mail.com " and "ana@mail.com" resolve to the same account.
const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const registerBodySchema = z.object({
  name: z.string().trim().min(1),
  email: emailSchema,
  password: z.string().min(8),
});

export const loginBodySchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
