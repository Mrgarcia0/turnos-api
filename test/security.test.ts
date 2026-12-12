import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { MISSING_QUEUE_ID } from './helpers.js';

// Unlike the other test files, this one builds the app with the real (low)
// limits, so the throttling behaviour itself is covered.
describe('security', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('rate limiting', () => {
    it('throttles POST /queues/:queueId/tickets after 10 requests per minute', async () => {
      const url = `/queues/${MISSING_QUEUE_ID}/tickets`;
      const responses = [];

      for (let attempt = 0; attempt < 11; attempt += 1) {
        responses.push(await app.inject({ method: 'POST', url, payload: { customerName: 'Ana' } }));
      }

      // The first ten requests reach the handler (404, the queue is missing);
      // the eleventh is rejected by the limiter before the handler runs.
      expect(responses.slice(0, 10).map((response) => response.statusCode)).toEqual(
        Array<number>(10).fill(404),
      );

      const throttled = responses[10];
      expect(throttled.statusCode).toBe(429);
      expect(throttled.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    });

    it('throttles POST /auth/login after 10 requests per minute', async () => {
      const responses = [];

      for (let attempt = 0; attempt < 11; attempt += 1) {
        responses.push(
          await app.inject({
            method: 'POST',
            url: '/auth/login',
            payload: { email: 'nobody@mail.com', password: 'wrong-password' },
          }),
        );
      }

      // The first ten reach the handler (401, wrong credentials); the eleventh
      // is throttled.
      expect(responses.slice(0, 10).map((response) => response.statusCode)).toEqual(
        Array<number>(10).fill(401),
      );

      const throttled = responses[10];
      expect(throttled.statusCode).toBe(429);
      expect(throttled.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    });
  });

  describe('CORS', () => {
    it('allows an origin listed in CORS_ORIGIN', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'http://localhost:5173' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('omits the CORS header for an origin that is not allowed', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'http://evil.example' },
      });

      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('answers the preflight request for an allowed origin', async () => {
      const response = await app.inject({
        method: 'OPTIONS',
        url: '/auth/login',
        headers: {
          origin: 'http://localhost:5173',
          'access-control-request-method': 'POST',
        },
      });

      expect(response.statusCode).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    // @fastify/cors only advertises GET, HEAD and POST unless told otherwise,
    // which blocked PATCH /queues/:id from the frontend. The preflight must
    // list every verb the API uses, starting with PATCH.
    it('allows PATCH in the preflight response', async () => {
      const response = await app.inject({
        method: 'OPTIONS',
        url: `/queues/${MISSING_QUEUE_ID}`,
        headers: {
          origin: 'http://localhost:5173',
          'access-control-request-method': 'PATCH',
          'access-control-request-headers': 'content-type, authorization',
        },
      });

      expect(response.statusCode).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173');

      const allowedMethods = response.headers['access-control-allow-methods'] as string;
      expect(allowedMethods).toContain('PATCH');
    });
  });
});
