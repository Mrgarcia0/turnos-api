import type { FastifyInstance } from 'fastify';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { RateLimitOverride } from '../src/config/rate-limit.js';
import { prisma } from '../src/lib/prisma.js';

export const VALID_PASSWORD = 'correct-horse-battery';

// Syntactically valid UUIDs that are never present in the database.
export const MISSING_QUEUE_ID = '01a260f6-cab7-7458-a75a-d82e3e6ff0b0';
export const MISSING_TICKET_ID = '01a26118-8061-75cc-aaa7-3de1edde9ad0';

// Most tests care about behaviour, not throttling, so they run with limits high
// enough never to trip. The dedicated 429 test builds the app with the real
// (low) limits instead.
const HIGH_RATE_LIMIT: RateLimitOverride = {
  global: { max: 1_000_000 },
  createTicket: { max: 1_000_000 },
  login: { max: 1_000_000 },
  publicQueue: { max: 1_000_000 },
};

export function buildTestApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  return buildApp({
    ...options,
    rateLimit: { ...HIGH_RATE_LIMIT, ...options.rateLimit },
  });
}

export type QueueBody = {
  id: string;
  name: string;
  isPaused: boolean;
  createdAt: string;
  waitingCount?: number;
};

type JwtPayload = {
  businessId: string;
  iat: number;
  exp: number;
};

export function decodeJwtPayload(token: string): JwtPayload {
  const [, payload] = token.split('.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

// Start every test from an empty database.
export async function truncateTables(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "businesses", "queues", "tickets" RESTART IDENTITY CASCADE',
  );
}

export async function registerAndLogin(app: FastifyInstance, email: string): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { name: 'Business', email, password: VALID_PASSWORD },
  });

  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password: VALID_PASSWORD },
  });

  return login.json().token as string;
}

export async function createQueue(
  app: FastifyInstance,
  token: string,
  name: string,
): Promise<QueueBody> {
  const response = await app.inject({
    method: 'POST',
    url: '/queues',
    headers: bearer(token),
    payload: { name },
  });

  return response.json() as QueueBody;
}

export function takeTicket(app: FastifyInstance, queueId: string, customerName: string) {
  return app.inject({
    method: 'POST',
    url: `/queues/${queueId}/tickets`,
    payload: { customerName },
  });
}

export async function seedWaiting(app: FastifyInstance, queueId: string, names: string[]) {
  const responses = await Promise.all(names.map((name) => takeTicket(app, queueId, name)));
  return responses.map((response) => response.json());
}

export function callNext(app: FastifyInstance, token: string, queueId: string) {
  return app.inject({
    method: 'POST',
    url: `/queues/${queueId}/call-next`,
    headers: bearer(token),
  });
}
