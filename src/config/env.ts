import 'dotenv/config';
import { z } from 'zod';

// Origin used by the Vite dev server (the frontend) when CORS_ORIGIN is not set.
const DEVELOPMENT_CORS_ORIGIN = 'http://localhost:5173';

// TRUST_PROXY accepts an IPv4 address or CIDR block; anything else is rejected.
const IPV4_PATTERN =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const DIGITS_PATTERN = /^\d+$/;

function isIpOrCidr(value: string): boolean {
  const [address, prefix] = value.split('/');

  if (!IPV4_PATTERN.test(address)) {
    return false;
  }

  // A bare IP has no prefix; a CIDR block needs a valid 0-32 prefix.
  return prefix === undefined || (DIGITS_PATTERN.test(prefix) && Number(prefix) <= 32);
}

// Parses TRUST_PROXY into the shape Fastify expects: false (off), a number of
// trusted proxy hops, or an IP/CIDR. 'true' is rejected on purpose: trusting
// every proxy lets a client spoof X-Forwarded-For and bypass the per-IP rate
// limit, so we force an explicit, safe value instead.
function parseTrustProxy(raw: string | undefined, ctx: z.RefinementCtx): false | number | string {
  const value = raw?.trim();

  if (!value || value === 'false') {
    return false;
  }

  if (value === 'true') {
    ctx.addIssue({
      code: 'custom',
      path: ['TRUST_PROXY'],
      message: "must be 'false', a number of hops or an IP/CIDR (not 'true')",
    });
    return false;
  }

  if (DIGITS_PATTERN.test(value)) {
    const hops = Number(value);

    if (hops < 1) {
      ctx.addIssue({ code: 'custom', path: ['TRUST_PROXY'], message: 'must be at least 1' });
      return false;
    }

    return hops;
  }

  if (isIpOrCidr(value)) {
    return value;
  }

  ctx.addIssue({
    code: 'custom',
    path: ['TRUST_PROXY'],
    message: 'must be a number of hops or an IPv4 address/CIDR',
  });
  return false;
}

// Parses DOCS_ENABLED into a boolean: on (default) or off. Anything else is
// rejected, so a typo cannot silently enable or disable the docs.
function parseDocsEnabled(raw: string | undefined, ctx: z.RefinementCtx): boolean {
  const value = raw?.trim();

  if (!value || value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  ctx.addIssue({
    code: 'custom',
    path: ['DOCS_ENABLED'],
    message: "must be 'true' or 'false'",
  });
  return true;
}

// Single source of truth for configuration. The rest of the code imports `env`
// instead of reading `process.env`, so a missing or malformed value stops the
// app at startup with a message naming the offending variable.
const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
    // Coerced from the string Fastify receives in the environment.
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Comma-separated list of origins allowed to call the API from a browser.
    CORS_ORIGIN: z.string().optional(),
    // Trust the X-Forwarded-For header when the API runs behind a proxy.
    TRUST_PROXY: z.string().optional(),
    // Serve the interactive OpenAPI docs at /docs.
    DOCS_ENABLED: z.string().optional(),
  })
  .transform((values, ctx) => {
    const rawCorsOrigin = values.CORS_ORIGIN?.trim();

    // In production the list is mandatory: refusing to start beats silently
    // allowing (or blocking) every origin.
    if (values.NODE_ENV === 'production' && !rawCorsOrigin) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGIN'],
        message: 'CORS_ORIGIN is required in production',
      });
    }

    return {
      DATABASE_URL: values.DATABASE_URL,
      JWT_SECRET: values.JWT_SECRET,
      PORT: values.PORT,
      NODE_ENV: values.NODE_ENV,
      CORS_ORIGIN: (rawCorsOrigin || DEVELOPMENT_CORS_ORIGIN)
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
      TRUST_PROXY: parseTrustProxy(values.TRUST_PROXY, ctx),
      DOCS_ENABLED: parseDocsEnabled(values.DOCS_ENABLED, ctx),
    };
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
