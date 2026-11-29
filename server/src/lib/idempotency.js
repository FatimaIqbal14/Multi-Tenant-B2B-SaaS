import crypto from 'node:crypto';
import { withTenant } from '../db/pool.js';
import { HttpError } from './httpError.js';

const KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,200}$/;

export function readIdempotencyKey(req) {
  const key = req.get('Idempotency-Key');
  if (!key) {
    throw new HttpError(400,
      'This request needs an Idempotency-Key header. Send a unique value (for example a UUID) and reuse it when you retry.',
      { 'Idempotency-Key': 'Required' }, 'IDEMPOTENCY_KEY_REQUIRED');
  }
  if (!KEY_PATTERN.test(key)) {
    throw new HttpError(400, 'Idempotency-Key must be 8–200 characters: letters, numbers, - _ . :',
      { 'Idempotency-Key': 'Invalid format' }, 'IDEMPOTENCY_KEY_INVALID');
  }
  return key;
}

/**
 * Run `handler(db)` at most once per (tenant, key).
 *
 * The key row and the business write happen in ONE transaction:
 *   - first request : claims the key, runs the handler, stores the response, commits
 *   - retry         : finds the stored response and replays it; the handler never runs again
 *   - concurrent twin: blocks on the unique index until the first commits, then replays
 *   - handler failed: everything rolls back, including the key, so a retry may run again
 */
export async function runIdempotent({ tenantId, userId, key, request, handler }) {
  const hash = crypto.createHash('sha256').update(JSON.stringify(request)).digest('hex');

  return withTenant(tenantId, async (db) => {
    await db.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'");

    const claim = await db.query(
      `INSERT INTO idempotency_keys (tenant_id, key, user_id, request_hash)
       VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id, key) DO NOTHING RETURNING key`,
      [tenantId, key, userId, hash]);

    if (claim.rowCount === 0) {
      const { rows: [saved] } = await db.query(
        'SELECT user_id, request_hash, response_status, response_body FROM idempotency_keys WHERE tenant_id = $1 AND key = $2',
        [tenantId, key]);
      if (saved.request_hash !== hash || saved.user_id !== userId) {
        throw new HttpError(422,
          'This Idempotency-Key was already used for a different request. Use a new key for a new request.',
          undefined, 'IDEMPOTENCY_KEY_REUSED');
      }
      return { status: saved.response_status, body: saved.response_body, replayed: true };
    }

    const result = await handler(db);
    await db.query(
      'UPDATE idempotency_keys SET response_status = $1, response_body = $2 WHERE tenant_id = $3 AND key = $4',
      [result.status, JSON.stringify(result.body), tenantId, key]);
    return { ...result, replayed: false };
  });
}
