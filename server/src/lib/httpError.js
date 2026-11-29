// Every error the API sends has the same shape (see README "Error response schema"):
//   { "error": { "code": "VALIDATION_ERROR", "message": "...", "fields": { ... }, "requestId": "..." } }
const DEFAULT_CODES = {
  400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE', 422: 'VALIDATION_ERROR', 429: 'RATE_LIMITED',
};

export class HttpError extends Error {
  constructor(status, message, fields, code) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.code = code ?? DEFAULT_CODES[status] ?? 'ERROR';
  }
}
