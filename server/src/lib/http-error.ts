// Throw this from any route or middleware; the error handler turns it
// into a JSON response with the given status code.
export class HttpError extends Error {
  status: number;
  // Extra fields merged into the JSON body, e.g. the server's copy on a conflict.
  details?: Record<string, unknown>;

  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
