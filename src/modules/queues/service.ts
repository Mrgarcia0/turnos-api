import { TicketStatus } from '../../generated/prisma/enums.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';

// Owned by the queues module, so both queue and ticket routes reuse the same
// pair of errors instead of redefining them.
export class QueueNotFoundError extends AppError {
  constructor() {
    super('QUEUE_NOT_FOUND', 404, 'Queue not found');
  }
}

export class QueuePausedError extends AppError {
  constructor() {
    super('QUEUE_PAUSED', 409, 'Queue is paused');
  }
}

export type Queue = {
  id: string;
  name: string;
  isPaused: boolean;
  createdAt: Date;
};

export type QueueWithWaitingCount = Queue & {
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

export async function updateQueue(
  businessId: string,
  queueId: string,
  input: UpdateQueueInput,
): Promise<Queue | null> {
  // Filtering by businessId makes "does not exist" and "belongs to someone else"
  // the same case, so we never reveal that a queue exists for another business.
  const { count } = await prisma.queue.updateMany({
    where: { id: queueId, businessId },
    data: input,
  });

  if (count === 0) {
    return null;
  }

  return prisma.queue.findUnique({
    where: { id: queueId },
    select: queueSelect,
  });
}
