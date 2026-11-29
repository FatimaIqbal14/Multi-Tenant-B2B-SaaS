import { HttpError } from '../lib/httpError.js';
import { env } from '../config/env.js';

export function notFound(_req, _res, next) { next(new HttpError(404, 'Route not found.')); }

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong on our side.';
  let fields;

  if (err instanceof HttpError) {
    ({ status, code, message, fields } = err);
  } else if (err.type === 'entity.parse.failed') {
    [status, code, message] = [400, 'BAD_REQUEST', 'The request body is not valid JSON.'];
  } else if (err.type === 'entity.too.large') {
    [status, code, message] = [413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.'];
  } else if (err.code === '23505') {            // unique_violation
    [status, code, message] = [409, 'CONFLICT', 'That value is already in use.'];
  } else if (err.code === '23514') {            // check_violation (last line of defence)
    [status, code, message] = [422, 'VALIDATION_ERROR', 'A value is outside the allowed range.'];
  } else {
    console.error(`[${req.id}]`, err);
  }

  res.status(status).json({
    error: {
      code, message,
      ...(fields && { fields }),
      requestId: req.id,
      ...(status === 500 && env.NODE_ENV !== 'production' && { detail: err.message }),
    },
  });
}
