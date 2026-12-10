import 'dotenv/config';
import { z } from 'zod';

// Single source of truth for configuration. The rest of the code imports `env`
// instead of reading `process.env`, so a missing or malformed value stops the
// app at startup with a message naming the offending variable.
const envSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z
    .string()
    .min(32, 'JWT_SECRET must be at least 32 characters long'),
  // Coerced from the string Fastify receives in the environment.
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');

  throw new Error(`Invalid environment variables:\n${problems}`);
}

export const env = parsed.data;

export type Env = typeof env;
