import { pool } from '../db/pool.js';
import { redis } from '../cache/index.js';
import { logger } from './logger.js';

/** The newest migration this code cannot run without. Readiness fails until it has been applied. */
export const REQUIRED_MIGRATION = '007_booking_status_changed_at.js';

let draining = false;
export const startDraining = () => { draining = true; };

/**
 * Liveness: "is this process running?" It deliberately checks NOTHING else. If it checked the database, a database
 * outage would make the orchestrator restart every healthy API container, which fixes nothing.
 */
export function health(_req, res) {
  res.set('Cache-Control', 'no-store').json({ status: 'ok', redis: redis.status() });
}

/** Readiness: "should this instance receive traffic?" PostgreSQL is required; Redis is reported but never required. */
export async function ready(_req, res) {
  const checks = { database: 'ok', migrations: 'ok', redis: redis.status() };
  try {
    await withTimeout(pool.query('SELECT 1'), 2000);
    try {
      const { rowCount } = await withTimeout(pool.query('SELECT 1 FROM schema_migrations WHERE name = $1', [REQUIRED_MIGRATION]), 2000);
      if (!rowCount) checks.migrations = 'pending';
    } catch {
      checks.migrations = 'pending';
    }
  } catch (err) {
    checks.database = 'unreachable';
    checks.migrations = 'unknown';
    logger.warn({ err: err.message }, 'readiness: database unreachable');
  }
  const ok = !draining && checks.database === 'ok' && checks.migrations === 'ok';
  res.status(ok ? 200 : 503).set('Cache-Control', 'no-store')
    .json({ status: ok ? 'ready' : draining ? 'draining' : 'not ready', checks });
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_r, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(timer));
}
