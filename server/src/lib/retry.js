const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Postgres + Stripe failures that are worth retrying (deadlocks, dropped connections, 5xx, rate limits). */
export function isTransient(err) {
  if (['40001', '40P01', '57P01', '08006', '08003', '08001'].includes(err?.code)) return true;
  if (['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED'].includes(err?.code)) return true;
  return ['StripeConnectionError', 'StripeRateLimitError'].includes(err?.type)
    || (err?.type === 'StripeAPIError' && err.statusCode >= 500);
}

export async function withRetry(fn, { retries = 2, baseMs = 150, shouldRetry = isTransient } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err)) throw err;
      await sleep(baseMs * 2 ** attempt + Math.random() * 50);   // exponential backoff + jitter
    }
  }
}
