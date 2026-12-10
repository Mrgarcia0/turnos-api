import { Prisma } from '../../generated/prisma/client.js';
import { TicketStatus } from '../../generated/prisma/enums.js';
import { prisma } from '../../lib/prisma.js';

// Picking a number is a read-then-write, so two requests can read the same
// "last number" and try to insert the same one. The unique index on
// (queueId, number) rejects the loser, which recomputes and tries again.
// The cap only exists so the loop can never run forever.
const MAX_ATTEMPTS = 25;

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

// Only the (queueId, number) unique index can raise a P2002 on ticket inserts.
function isNumberConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function createTicket(queueId: string, customerName: string): Promise<TicketCreated> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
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

        // Highest number so far for this queue; the first ticket starts at 1.
        const last = await tx.ticket.findFirst({
          where: { queueId },
          orderBy: { number: 'desc' },
          select: { number: true },
        });

        const number = (last?.number ?? 0) + 1;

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
    } catch (error) {
      if (attempt < MAX_ATTEMPTS && isNumberConflict(error)) {
        continue;
      }

      throw error;
    }
  }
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
