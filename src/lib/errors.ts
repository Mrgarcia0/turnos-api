export type ErrorDetail = {
  path: string;
  message: string;
};

// Base class for every error we raise on purpose. Carrying the HTTP status and
// a stable, machine-readable code lets the global error handler format any of
// them without knowing which module threw it: routes never build an error body
// themselves, they just throw.
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: ErrorDetail[];

  constructor(
    code: string,
    statusCode: number,
    message: string,
    details?: ErrorDetail[],
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized') {
    super('UNAUTHORIZED', 401, message);
  }
}
