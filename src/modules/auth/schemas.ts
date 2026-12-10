import { z } from 'zod';

// Normalize first (trim + lowercase) and only then validate the email format,
// so "Ana@Mail.com " and "ana@mail.com" resolve to the same account.
const emailSchema = z.string().trim().toLowerCase().pipe(z.email());

export const registerBodySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .meta({ description: 'Business name', examples: ['Peluqueria Ana'] }),
  email: emailSchema.meta({
    description: 'Email used to log in; stored lowercased',
    examples: ['peluqueria@ejemplo.com'],
  }),
  password: z
    .string()
    .min(8)
    .meta({ description: 'Password, at least 8 characters', examples: ['correct-horse-battery'] }),
});

export const loginBodySchema = z.object({
  email: emailSchema.meta({
    description: 'Registered email',
    examples: ['peluqueria@ejemplo.com'],
  }),
  password: z
    .string()
    .min(1)
    .meta({ description: 'Account password', examples: ['correct-horse-battery'] }),
});

// Public shape of a business. `passwordHash` is never part of it, so the response
// schema cannot leak it even if a service ever returned the whole record.
export const businessProfileSchema = z.object({
  id: z
    .uuid()
    .meta({ description: 'Business id', examples: ['018f1f2e-1c3f-7c1a-9f2b-6b1d0a5c9e10'] }),
  name: z.string().meta({ description: 'Business name', examples: ['Peluqueria Ana'] }),
  email: z.email().meta({ description: 'Business email', examples: ['peluqueria@ejemplo.com'] }),
  createdAt: z.date().meta({
    description: 'Creation timestamp (ISO 8601)',
    examples: ['2026-01-31T09:00:00.000Z'],
  }),
});

export const loginResponseSchema = z.object({
  token: z.string().meta({
    description: 'JWT access token; send it as "Authorization: Bearer <token>"',
    examples: ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...'],
  }),
  business: businessProfileSchema,
});

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
