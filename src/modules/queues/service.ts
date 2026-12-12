import { TicketStatus } from '../../generated/prisma/enums.js';
import { QueueNotFoundError } from '../../lib/domain-errors.js';
import { prisma } from '../../lib/prisma.js';

export type Queue = {
  id: string;
  name: string;
  isPaused: boolean;
  createdAt: Date;
};

export type QueueWithWaitingCount = Queue & {
  waitingCount: number;
};

// The trimmed view the public page gets: enough to render "now serving" and the
// queue status, and nothing that identifies or exposes the business.
export type PublicQueueView = {
  name: string;
  businessName: string;
  isPaused: boolean;
  waitingCount: number;
};

export type CreateQueueInput = {
  name: string;
};

export type UpdateQueueInput = {
  name?: string;
  isPaused?: boolean;
};

// `select` keeps the response shape explicit and stable.
const queueSelect = {
  id: true,
  name: true,
  isPaused: true,
  createdAt: true,
} as const;

// Filtered relation count: only tickets still in WAITING are counted.
const queueWithWaitingCountSelect = {
  ...queueSelect,
  _count: { select: { tickets: { where: { status: TicketStatus.WAITING } } } },
} as const;

export function createQueue(businessId: string, input: CreateQueueInput): Promise<Queue> {
  return prisma.queue.create({
    data: {
      name: input.name,
      businessId,
    },
    select: queueSelect,
  });
}

export async function listQueues(businessId: string): Promise<QueueWithWaitingCount[]> {
  const queues = await prisma.queue.findMany({
    where: { businessId },
    orderBy: { createdAt: 'asc' },
    select: queueWithWaitingCountSelect,
  });

  return queues.map(({ _count, ...queue }) => ({ ...queue, waitingCount: _count.tickets }));
}

// Public, unauthenticated lookup for the page the QR points to. Filters the
// waiting count the same way listQueues does, and returns only the three
// fields the page needs plus the business name.
export async function getPublicQueueView(queueId: string): Promise<PublicQueueView> {
  const queue = await prisma.queue.findUnique({
    where: { id: queueId },
    select: {
      name: true,
      isPaused: true,
      business: { select: { name: true } },
      _count: { select: { tickets: { where: { status: TicketStatus.WAITING } } } },
    },
  });

  if (!queue) {
    throw new QueueNotFoundError();
  }

  return {
    name: queue.name,
    businessName: queue.business.name,
    isPaused: queue.isPaused,
    waitingCount: queue._count.tickets,
  };
}

export async function updateQueue(
  businessId: string,
  queueId: string,
  input: UpdateQueueInput,
): Promise<Queue> {
  // Filtering by businessId makes "does not exist" and "belongs to someone else"
  // the same case, so we never reveal that a queue exists for another business.
  const { count } = await prisma.queue.updateMany({
    where: { id: queueId, businessId },
    data: input,
  });

  if (count === 0) {
    throw new QueueNotFoundError();
  }

  return prisma.queue.findUniqueOrThrow({
    where: { id: queueId },
    select: queueSelect,
  });
}
