import { TicketStatus } from '../../generated/prisma/enums.js';
import { prisma } from '../../lib/prisma.js';

export class QueueNotFoundError extends Error {
  constructor() {
    super('Queue not found');
    this.name = 'QueueNotFoundError';
  }
}

export class QueuePausedError extends Error {
  constructor() {
    super('Queue is paused');
    this.name = 'QueuePausedError';
  }
}

export type TicketCreated = {
  id: string;
  number: number;
  status: TicketStatus;
  position: number;
};

export type TicketView = {
  number: number;
  status: TicketStatus;
  queueName: string;
  position: number | null;
};

export async function createTicket(queueId: string, customerName: string): Promise<TicketCreated> {
  return prisma.$transaction(async (tx) => {
    const queue = await tx.queue.findUnique({
      where: { id: queueId },
      select: { isPaused: true },
    });

    if (!queue) {
      throw new QueueNotFoundError();
    }

    if (queue.isPaused) {
      throw new QueuePausedError();
    }

    // Atomically reserve the next number for this queue. PostgreSQL takes a row
    // lock for the duration of the UPDATE, so concurrent requests for the same
    // queue run one after another and each reads back a distinct value. Queues
    // are different rows, so they never wait on each other.
    const { lastTicketNumber: number } = await tx.queue.update({
      where: { id: queueId },
      data: { lastTicketNumber: { increment: 1 } },
      select: { lastTicketNumber: true },
    });

    const ticket = await tx.ticket.create({
      data: { queueId, number, customerName },
      select: { id: true, number: true, status: true },
    });

    // Everyone still WAITING with a lower number was taken before this one.
    const position = await tx.ticket.count({
      where: { queueId, status: TicketStatus.WAITING, number: { lt: number } },
    });

    return { ...ticket, position };
  });
}

export async function getTicketById(ticketId: string): Promise<TicketView | null> {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      number: true,
      status: true,
      queueId: true,
      queue: { select: { name: true } },
    },
  });

  if (!ticket) {
    return null;
  }

  const position =
    ticket.status === TicketStatus.WAITING
      ? await prisma.ticket.count({
          where: {
            queueId: ticket.queueId,
            status: TicketStatus.WAITING,
            number: { lt: ticket.number },
          },
        })
      : null;

  return {
    number: ticket.number,
    status: ticket.status,
    queueName: ticket.queue.name,
    position,
  };
}
