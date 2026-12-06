// HttpError: the single error type modules throw for caller-visible failures.
// `code` is a stable machine-readable string (e.g. 'not_found', 'conflict').
// The message must never interpolate config values.
export class HttpError extends Error {
  constructor(status, code, message = code) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}
