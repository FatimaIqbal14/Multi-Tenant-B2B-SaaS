import Redis from 'ioredis';
import { env } from '../config/env.js';

/**
 * One shared Redis connection, configured to FAIL FAST.
 *
 * A cache must never be the reason a request is slow or broken, so:
 *  - enableOfflineQueue: false   -> while Redis is down, commands are rejected at once instead of piling up in memory
 *  - commandTimeout / connectTimeout -> a hung Redis costs at most ~250 ms per call, never a stuck request
 *  - retryStrategy               -> reconnects forever in the background with capped backoff (no restart needed)
 *  - every call site goes through `safe()` below and treats ANY failure as "no cache, use the database"
 *
 * REDIS_URL unset -> `client` is null and the whole cache layer reports "disabled".
 */
export const client = env.REDIS_URL
  ? new Redis(env.REDIS_URL, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      connectTimeout: 1000,
      commandTimeout: 250,
      retryStrategy: (times) => Math.min(200 * 2 ** Math.min(times, 5), 5000),
      reconnectOnError: () => false,
    })
  : null;

const state = { lastError: null, lastErrorAt: null, lastOkAt: null, loggedDown: false };

if (client) {
  client.on('ready', () => {
    state.lastOkAt = Date.now();
    if (state.loggedDown) console.log('🟢 Redis is back — settings cache re-enabled');
    state.loggedDown = false;
  });
  // Without a listener an 'error' event would crash the process. Log once per outage, not once per retry.
  client.on('error', (err) => {
    state.lastError = err.message || String(err);
    state.lastErrorAt = Date.now();
    if (!state.loggedDown) {
      state.loggedDown = true;
      console.warn(`🟠 Redis unavailable (${state.lastError}) — serving settings from PostgreSQL until it returns`);
    }
  });
}

/** 'disabled' (no REDIS_URL) | 'up' | 'down'. Synchronous and free: it reads the client's own state. */
export function redisState() {
  if (!client) return 'disabled';
  return client.status === 'ready' ? 'up' : 'down';
}

/**
 * Run a Redis operation; resolves to `{ ok: true, value }` or `{ ok: false, error }`. NEVER rejects.
 * Callers decide what "not ok" means (for the settings cache: fall back to the database).
 */
export async function safe(op) {
  if (!client) return { ok: false, error: new Error('Redis is not configured') };
  if (client.status !== 'ready') return { ok: false, error: new Error(`Redis is ${client.status}`) };
  try {
    const value = await op(client);
    state.lastOkAt = Date.now();
    return { ok: true, value };
  } catch (error) {
    state.lastError = error.message || String(error);
    state.lastErrorAt = Date.now();
    return { ok: false, error };
  }
}

/** Round-trip latency for the admin "cache status" card and /api/health. */
export async function ping() {
  const started = process.hrtime.bigint();
  const r = await safe((c) => c.ping());
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return r.ok ? { ok: true, latencyMs: Math.round(ms * 10) / 10 } : { ok: false, latencyMs: null };
}

export const redisDiagnostics = () => ({ ...state });

export async function closeRedis() {
  if (client) await client.quit().catch(() => client.disconnect());
}
