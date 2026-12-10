import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import {
  MISSING_QUEUE_ID,
  MISSING_TICKET_ID,
  createQueue,
  registerAndLogin,
  takeTicket,
  truncateTables,
} from './helpers.js';

type TicketCreated = {
  id: string;
  number: number;
  status: string;
  position: number;
};

describe('tickets module (public)', () => {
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

  async function createBusinessWithQueue(name: string, isPaused = false): Promise<{ id: string }> {
    const token = await registerAndLogin(app, 'owner@mail.com');
    const queue = await createQueue(app, token, name);

    if (isPaused) {
      await prisma.queue.update({ where: { id: queue.id }, data: { isPaused: true } });
    }

    return queue;
  }

  describe('POST /queues/:queueId/tickets', () => {
    it('assigns consecutive numbers and tells each customer how many are ahead', async () => {
      const queue = await createBusinessWithQueue('Corte');

      const first = await takeTicket(app, queue.id, 'Ana');
      const second = await takeTicket(app, queue.id, 'Beto');
      const third = await takeTicket(app, queue.id, 'Caro');

      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ number: 1, status: 'WAITING', position: 0 });
      expect(second.json()).toMatchObject({ number: 2, status: 'WAITING', position: 1 });
      expect(third.json()).toMatchObject({ number: 3, status: 'WAITING', position: 2 });
    });

    it('counts only the tickets that are still waiting ahead', async () => {
      const queue = await createBusinessWithQueue('Corte');

      const ana = (await takeTicket(app, queue.id, 'Ana')).json() as TicketCreated;
      await takeTicket(app, queue.id, 'Beto');

      // Ana is served, so she no longer counts towards anyone's position.
      await prisma.ticket.update({ where: { id: ana.id }, data: { status: 'SERVED' } });

      const third = await takeTicket(app, queue.id, 'Caro');

      expect(third.json()).toMatchObject({ number: 3, position: 1 });
    });

    it('trims the customer name before storing it', async () => {
      const queue = await createBusinessWithQueue('Corte');

      const response = await takeTicket(app, queue.id, '  Ana  ');
      const stored = await prisma.ticket.findUnique({ where: { id: response.json().id } });

      expect(stored?.customerName).toBe('Ana');
    });

    it('returns 400 for a blank customer name', async () => {
      const queue = await createBusinessWithQueue('Corte');

      const response = await takeTicket(app, queue.id, '   ');

      expect(response.statusCode).toBe(400);
    });

    it('returns 400 for a customer name longer than 50 characters', async () => {
      const queue = await createBusinessWithQueue('Corte');

      const response = await takeTicket(app, queue.id, 'a'.repeat(51));

      expect(response.statusCode).toBe(400);
    });

    it('returns 404 when the queue does not exist', async () => {
      const response = await takeTicket(app, MISSING_QUEUE_ID, 'Ana');

      expect(response.statusCode).toBe(404);
    });

    it('returns 409 when the queue is paused', async () => {
      const queue = await createBusinessWithQueue('Corte', true);

      const response = await takeTicket(app, queue.id, 'Ana');

      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: { code: 'QUEUE_PAUSED', message: 'Queue is paused' },
      });
    });

    it('returns 404 with the shared error envelope when the queue does not exist', async () => {
      const response = await takeTicket(app, MISSING_QUEUE_ID, 'Ana');

      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: { code: 'QUEUE_NOT_FOUND', message: 'Queue not found' },
      });
    });

    it('returns 400 when the queue id is not a UUID', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/queues/not-a-uuid/tickets',
        payload: { customerName: 'Ana' },
      });

      expect(response.statusCode).toBe(400);
    });

    it('assigns numbers 1 to 10 with no duplicates when 10 tickets are taken at once', async () => {
      const queue = await createBusinessWithQueue('Corte');

      const responses = await Promise.all(
        Array.from({ length: 10 }, (_value, index) =>
          takeTicket(app, queue.id, `Cliente ${index}`),
        ),
      );

      for (const response of responses) {
        expect(response.statusCode).toBe(201);
      }

      const numbers = responses
        .map((response) => (response.json() as TicketCreated).number)
        .sort((a, b) => a - b);

      expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });
  });

  describe('GET /tickets/:id', () => {
    it('returns the number, status, queue name and position', async () => {
      const queue = await createBusinessWithQueue('Corte');
      await takeTicket(app, queue.id, 'Ana');
      const beto = (await takeTicket(app, queue.id, 'Beto')).json() as TicketCreated;

      const response = await app.inject({ method: 'GET', url: `/tickets/${beto.id}` });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        number: 2,
        status: 'WAITING',
        queueName: 'Corte',
        position: 1,
      });
    });

    it('returns a null position once the ticket is no longer waiting', async () => {
      const queue = await createBusinessWithQueue('Corte');
      const ana = (await takeTicket(app, queue.id, 'Ana')).json() as TicketCreated;

      await prisma.ticket.update({ where: { id: ana.id }, data: { status: 'CALLED' } });

      const response = await app.inject({ method: 'GET', url: `/tickets/${ana.id}` });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        number: 1,
        status: 'CALLED',
        queueName: 'Corte',
        position: null,
      });
    });

    it('returns 404 for an unknown ticket id', async () => {
      const response = await app.inject({ method: 'GET', url: `/tickets/${MISSING_TICKET_ID}` });

      expect(response.statusCode).toBe(404);
    });

    it('returns 400 when the ticket id is not a UUID', async () => {
      const response = await app.inject({ method: 'GET', url: '/tickets/not-a-uuid' });

      expect(response.statusCode).toBe(400);
    });
  });
});
