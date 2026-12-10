import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import {
  MISSING_QUEUE_ID,
  MISSING_TICKET_ID,
  bearer,
  callNext,
  createQueue,
  registerAndLogin,
  seedWaiting,
  truncateTables,
} from './helpers.js';

type TicketCreated = { id: string; number: number; status: string };
type TicketDetail = {
  id: string;
  number: number;
  customerName: string;
  status: string;
  takenAt: string;
  calledAt: string | null;
  finishedAt: string | null;
};

describe('tickets module (business)', () => {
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

  describe('authentication', () => {
    it('returns 401 on every business route without a token', async () => {
      const responses = await Promise.all([
        app.inject({ method: 'GET', url: `/queues/${MISSING_QUEUE_ID}/tickets` }),
        app.inject({ method: 'POST', url: `/queues/${MISSING_QUEUE_ID}/call-next` }),
        app.inject({ method: 'PATCH', url: `/tickets/${MISSING_TICKET_ID}/serve` }),
        app.inject({ method: 'PATCH', url: `/tickets/${MISSING_TICKET_ID}/absent` }),
      ]);

      for (const response of responses) {
        expect(response.statusCode).toBe(401);
      }
    });
  });

  describe('GET /queues/:queueId/tickets', () => {
    it('lists the queue tickets ordered by number', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      await seedWaiting(app, queue.id, ['Ana', 'Beto', 'Caro']);

      const response = await app.inject({
        method: 'GET',
        url: `/queues/${queue.id}/tickets`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(200);
      const numbers = (response.json() as TicketDetail[]).map((ticket) => ticket.number);
      expect(numbers).toEqual([1, 2, 3]);
      expect(response.json()[0]).toMatchObject({ customerName: 'Ana', status: 'WAITING' });
    });

    it('returns an empty list for a queue with no tickets', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');

      const response = await app.inject({
        method: 'GET',
        url: `/queues/${queue.id}/tickets`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual([]);
    });

    it('filters tickets by status', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana', 'Beto', 'Caro'])) as TicketCreated[];
      await callNext(app, token, queue.id);

      const response = await app.inject({
        method: 'GET',
        url: `/queues/${queue.id}/tickets?status=CALLED`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(200);
      const tickets = response.json() as TicketDetail[];
      expect(tickets).toHaveLength(1);
      expect(tickets[0]).toMatchObject({ id: ana.id, status: 'CALLED' });
    });

    it('returns 400 for an unknown status filter', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');

      const response = await app.inject({
        method: 'GET',
        url: `/queues/${queue.id}/tickets?status=DONE`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 when the queue id is not a UUID', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');

      const response = await app.inject({
        method: 'GET',
        url: '/queues/not-a-uuid/tickets',
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(400);
    });

    it('returns 404 for a queue owned by another business', async () => {
      const ownerToken = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, ownerToken, 'Corte');
      await seedWaiting(app, queue.id, ['Ana']);

      const intruderToken = await registerAndLogin(app, 'intruder@mail.com');

      const response = await app.inject({
        method: 'GET',
        url: `/queues/${queue.id}/tickets`,
        headers: bearer(intruderToken),
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('POST /queues/:queueId/call-next', () => {
    it('calls the lowest waiting ticket and stores calledAt', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana', 'Beto'])) as TicketCreated[];

      const response = await callNext(app, token, queue.id);

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: ana.id, number: 1, status: 'CALLED' });

      const stored = await prisma.ticket.findUnique({ where: { id: ana.id } });
      expect(stored?.status).toBe('CALLED');
      expect(stored?.calledAt).toBeInstanceOf(Date);
      expect(stored?.finishedAt).toBeNull();
    });

    it('returns 204 when there is nobody waiting', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');

      const response = await callNext(app, token, queue.id);

      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
    });

    it('returns 404 for a queue owned by another business', async () => {
      const ownerToken = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, ownerToken, 'Corte');
      await seedWaiting(app, queue.id, ['Ana']);

      const intruderToken = await registerAndLogin(app, 'intruder@mail.com');

      const response = await callNext(app, intruderToken, queue.id);

      expect(response.statusCode).toBe(404);
    });

    it('returns 404 for a queue that does not exist', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');

      const response = await callNext(app, token, MISSING_QUEUE_ID);

      expect(response.statusCode).toBe(404);
    });

    it('gives each of 5 simultaneous calls a distinct ticket, or 204 when the queue runs dry', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      await seedWaiting(app, queue.id, ['Ana', 'Beto', 'Caro']);

      const responses = await Promise.all(
        Array.from({ length: 5 }, () => callNext(app, token, queue.id)),
      );

      const called = responses.filter((response) => response.statusCode === 200);
      const empty = responses.filter((response) => response.statusCode === 204);

      expect(called).toHaveLength(3);
      expect(empty).toHaveLength(2);

      const numbers = called
        .map((response) => (response.json() as TicketDetail).number)
        .sort((a, b) => a - b);

      expect(numbers).toEqual([1, 2, 3]);
      expect(new Set(called.map((response) => response.json().id)).size).toBe(3);
    });
  });

  describe('PATCH /tickets/:id/serve and /absent', () => {
    it('serves a called ticket and stores finishedAt', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana'])) as TicketCreated[];
      await callNext(app, token, queue.id);

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/serve`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: ana.id, status: 'SERVED' });

      const stored = await prisma.ticket.findUnique({ where: { id: ana.id } });
      expect(stored?.status).toBe('SERVED');
      expect(stored?.finishedAt).toBeInstanceOf(Date);
    });

    it('marks a called ticket as absent and stores finishedAt', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana'])) as TicketCreated[];
      await callNext(app, token, queue.id);

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/absent`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ id: ana.id, status: 'ABSENT' });

      const stored = await prisma.ticket.findUnique({ where: { id: ana.id } });
      expect(stored?.status).toBe('ABSENT');
      expect(stored?.finishedAt).toBeInstanceOf(Date);
    });

    it('returns 409 when serving a ticket that is still waiting', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana'])) as TicketCreated[];

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/serve`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(409);
    });

    it('returns 409 when serving a ticket that was already served', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana'])) as TicketCreated[];
      await callNext(app, token, queue.id);
      await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/serve`,
        headers: bearer(token),
      });

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/serve`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(409);
    });

    it('returns 409 when marking as absent a ticket that is still waiting', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, token, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana'])) as TicketCreated[];

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/absent`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(409);
    });

    it('returns 404 for a ticket that does not exist', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${MISSING_TICKET_ID}/serve`,
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(404);
    });

    it('returns 404 for a ticket owned by another business', async () => {
      const ownerToken = await registerAndLogin(app, 'owner@mail.com');
      const queue = await createQueue(app, ownerToken, 'Corte');
      const [ana] = (await seedWaiting(app, queue.id, ['Ana'])) as TicketCreated[];
      await callNext(app, ownerToken, queue.id);

      const intruderToken = await registerAndLogin(app, 'intruder@mail.com');

      const response = await app.inject({
        method: 'PATCH',
        url: `/tickets/${ana.id}/serve`,
        headers: bearer(intruderToken),
      });

      expect(response.statusCode).toBe(404);
    });

    it('returns 400 when the ticket id is not a UUID', async () => {
      const token = await registerAndLogin(app, 'owner@mail.com');

      const response = await app.inject({
        method: 'PATCH',
        url: '/tickets/not-a-uuid/serve',
        headers: bearer(token),
      });

      expect(response.statusCode).toBe(400);
    });
  });
});
