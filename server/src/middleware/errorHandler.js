import { logger } from '../ops/logger.js';
import { HttpError } from '../lib/httpError.js';
import { env } from '../config/env.js';

function fromStripeError(err) {
  switch (err.type) {
    case 'StripeCardError': return { status: 402, code: 'CARD_ERROR', message: err.message };
    case 'StripeRateLimitError': return { status: 429, code: 'RATE_LIMITED', message: 'Too many requests to the payment provider. Try again shortly.' };
    case 'StripeAuthenticationError': return { status: 503, code: 'BILLING_NOT_CONFIGURED', message: 'Stripe rejected the API key. Check STRIPE_SECRET_KEY in .env.' };
    case 'StripeConnectionError':
    case 'StripeAPIError': return { status: 502, code: 'UPSTREAM_ERROR', message: 'Our payment provider is having trouble. Please try again.' };
    default: return { status: 400, code: 'BILLING_REQUEST_REJECTED', message: err.message };   // e.g. invalid request
  }
}

export function notFound(_req, _res, next) { next(new HttpError(404, 'Route not found.')); }

export function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong on our side.';
  let fields;

  if (err instanceof HttpError) {
    ({ status, code, message, fields } = err);
  } else if (typeof err.type === 'string' && err.type.startsWith('Stripe')) {
    ({ status, code, message } = fromStripeError(err));
    (req.log ?? logger).error({ stripeType: err.type, err: err.message }, 'Stripe request failed');
  } else if (err.type === 'entity.parse.failed') {
    [status, code, message] = [400, 'BAD_REQUEST', 'The request body is not valid JSON.'];
  } else if (err.type === 'entity.too.large') {
    [status, code, message] = [413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.'];
  } else if (err.code === '23505') {            // unique_violation
    [status, code, message] = [409, 'CONFLICT', 'That value is already in use.'];
  } else if (err.code === '23514') {            // check_violation (last line of defence)
    [status, code, message] = [422, 'VALIDATION_ERROR', 'A value is outside the allowed range.'];
  } else {
    (req.log ?? logger).error({ err }, 'unhandled error');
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
