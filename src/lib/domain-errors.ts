import { AppError } from './errors.js';

// Domain errors raised by more than one module live here, so a module never has
// to import another module's service just to throw the right error. Errors that
// belong to a single module stay in that module's service.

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
