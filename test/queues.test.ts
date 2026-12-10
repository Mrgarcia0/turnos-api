import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import {
  MISSING_QUEUE_ID,
  type QueueBody,
  bearer,
  createQueue,
  registerAndLogin,
  truncateTables,
} from './helpers.js';

describe('queues module', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateTables();
  });

  describe('POST /queues', () => {
    it('requires authentication', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/queues',
        payload: { name: 'Corte' },
      });

      expect(response.statusCode).toBe(401);
    });

    it('creates the queue and returns 201 with the trimmed name', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'POST',
        url: '/queues',
        headers: bearer(token),
        payload: { name: '  Corte  ' },
      });

      expect(response.statusCode).toBe(201);

      const body = response.json();
      expect(typeof body.id).toBe('string');
      expect(body.name).toBe('Corte');
      expect(body.isPaused).toBe(false);
    });

    it('returns 400 for a missing name', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'POST',
        url: '/queues',
        headers: bearer(token),
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for a whitespace-only name', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'POST',
        url: '/queues',
        headers: bearer(token),
        payload: { name: '   ' },
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for a name longer than 50 characters', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'POST',
        url: '/queues',
        headers: bearer(token),
        payload: { name: 'a'.repeat(51) },
      });

      expect(response.statusCode).toBe(400);
    });

    it('accepts a name of exactly 50 characters', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'POST',
        url: '/queues',
        headers: bearer(token),
        payload: { name: 'a'.repeat(50) },
      });

      expect(response.statusCode).toBe(201);
    });
  });

  describe('GET /queues', () => {
    it('requires authentication', async () => {
      const response = await app.inject({ method: 'GET', url: '/queues' });

      expect(response.statusCode).toBe(401);
    });

    it('lists only the queues of the authenticated business, with their waiting counts', async () => {
      const ana = await registerAndLogin(app, 'ana@mail.com');
      const beto = await registerAndLogin(app, 'beto@mail.com');

      const corte = await createQueue(app, ana, 'Corte');
      await createQueue(app, ana, 'Barba');
      await createQueue(app, beto, 'Otro negocio');

      await prisma.ticket.createMany({
        data: [
          { queueId: corte.id, number: 1, customerName: 'Ana', status: 'WAITING' },
          { queueId: corte.id, number: 2, customerName: 'Beto', status: 'WAITING' },
          { queueId: corte.id, number: 3, customerName: 'Caro', status: 'SERVED' },
        ],
      });

      const response = await app.inject({ method: 'GET', url: '/queues', headers: bearer(ana) });

      expect(response.statusCode).toBe(200);

      const body = response.json() as QueueBody[];
      // Only Ana's queues, never Beto's.
      expect(body.map((queue) => queue.name).sort()).toEqual(['Barba', 'Corte']);

      const corteResult = body.find((queue) => queue.name === 'Corte');
      expect(corteResult?.waitingCount).toBe(2);

      const barbaResult = body.find((queue) => queue.name === 'Barba');
      expect(barbaResult?.waitingCount).toBe(0);
    });
  });

  describe('PATCH /queues/:id', () => {
    it('requires authentication', async () => {
      const response = await app.inject({
        method: 'PATCH',
        url: `/queues/${MISSING_QUEUE_ID}`,
        payload: { name: 'Corte' },
      });

      expect(response.statusCode).toBe(401);
    });

    it('returns 400 when the id is not a UUID', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'PATCH',
        url: '/queues/not-a-uuid',
        headers: bearer(token),
        payload: { name: 'Corte' },
      });

      expect(response.statusCode).toBe(400);
    });

    it('updates name and isPaused', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');
      const queue = await createQueue(app, token, 'Corte');

      const response = await app.inject({
        method: 'PATCH',
        url: `/queues/${queue.id}`,
        headers: bearer(token),
        payload: { name: 'Corte premium', isPaused: true },
      });

      expect(response.statusCode).toBe(200);

      const body = response.json();
      expect(body.name).toBe('Corte premium');
      expect(body.isPaused).toBe(true);
    });

    it('returns 400 when the body has no fields to update', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');
      const queue = await createQueue(app, token, 'Corte');

      const response = await app.inject({
        method: 'PATCH',
        url: `/queues/${queue.id}`,
        headers: bearer(token),
        payload: {},
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 404 when the queue does not exist', async () => {
      const token = await registerAndLogin(app, 'ana@mail.com');

      const response = await app.inject({
        method: 'PATCH',
        url: `/queues/${MISSING_QUEUE_ID}`,
        headers: bearer(token),
        payload: { name: 'Corte' },
      });

      expect(response.statusCode).toBe(404);
    });

    it('returns 404 and changes nothing when the queue belongs to another business', async () => {
      const ana = await registerAndLogin(app, 'ana@mail.com');
      const beto = await registerAndLogin(app, 'beto@mail.com');

      const queue = await createQueue(app, ana, 'Corte');

      const response = await app.inject({
        method: 'PATCH',
        url: `/queues/${queue.id}`,
        headers: bearer(beto),
        payload: { name: 'Hijacked' },
      });

      expect(response.statusCode).toBe(404);

      const stored = await prisma.queue.findUnique({ where: { id: queue.id } });
      expect(stored?.name).toBe('Corte');
    });
  });
});
