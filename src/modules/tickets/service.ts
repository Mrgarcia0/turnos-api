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

export class TicketNotFoundError extends Error {
  constructor() {
    super('Ticket not found');
    this.name = 'TicketNotFoundError';
  }
}

export class InvalidTicketStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTicketStateError';
  }
}

const ticketSelect = {
  id: true,
  number: true,
  customerName: true,
  status: true,
  takenAt: true,
  calledAt: true,
  finishedAt: true,
} as const;

export type TicketDetail = {
  id: string;
  number: number;
  customerName: string;
  status: TicketStatus;
  takenAt: Date;
  calledAt: Date | null;
  finishedAt: Date | null;
};

// Returns null when the queue does not exist or belongs to another business,
// so the caller can answer 404 without revealing which of the two it was.
export async function listQueueTickets(
  businessId: string,
  queueId: string,
  status?: TicketStatus,
): Promise<TicketDetail[] | null> {
  const queue = await prisma.queue.findFirst({
    where: { id: queueId, businessId },
    select: { id: true },
  });

  if (!queue) {
    return null;
  }

  return prisma.ticket.findMany({
    where: { queueId, ...(status === undefined ? {} : { status }) },
    orderBy: { number: 'asc' },
    select: ticketSelect,
  });
}

// Returns null when there is nobody waiting, so the caller can answer 204.
export async function callNextTicket(
  businessId: string,
  queueId: string,
): Promise<TicketDetail | null> {
  return prisma.$transaction(async (tx) => {
    const queue = await tx.queue.findFirst({
      where: { id: queueId, businessId },
      select: { id: true },
    });

    if (!queue) {
      throw new QueueNotFoundError();
    }

    // Claim the lowest waiting ticket. `FOR UPDATE` locks that row until the
    // transaction ends; `SKIP LOCKED` makes a concurrent call skip the locked
    // row and take the next free one instead of waiting for it. Two employees
    // calling at once therefore get two different tickets, each on the first
    // try, and neither has to retry.
    const [claimed] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "tickets"
      WHERE "queueId" = ${queueId} AND "status" = 'WAITING'
      ORDER BY "number" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;

    if (!claimed) {
      return null;
    }

    return tx.ticket.update({
      where: { id: claimed.id },
      data: { status: TicketStatus.CALLED, calledAt: new Date() },
      select: ticketSelect,
    });
  });
}

type CompletionStatus = typeof TicketStatus.SERVED | typeof TicketStatus.ABSENT;

export async function completeTicket(
  businessId: string,
  ticketId: string,
  nextStatus: CompletionStatus,
): Promise<TicketDetail> {
  // Filtering by businessId folds "does not exist" and "belongs to someone
  // else" into the same 404.
  const ticket = await prisma.ticket.findFirst({
    where: { id: ticketId, queue: { businessId } },
    select: { status: true },
  });

  if (!ticket) {
    throw new TicketNotFoundError();
  }

  if (ticket.status !== TicketStatus.CALLED) {
    throw new InvalidTicketStateError('Only a called ticket can be completed');
  }

  // Conditional on the current status: if another employee transitions it
  // first, this matches zero rows and we report a conflict instead of blindly
  // overwriting the finished ticket.
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, status: TicketStatus.CALLED },
    data: { status: nextStatus, finishedAt: new Date() },
  });

  if (count === 0) {
    throw new InvalidTicketStateError('Only a called ticket can be completed');
  }

  return prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, select: ticketSelect });
}
