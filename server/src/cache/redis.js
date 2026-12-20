import Redis from 'ioredis';

/**
 * A deliberately small Redis wrapper whose one job is to make Redis OPTIONAL at runtime.
 *
 * Contract: no method here ever throws or hangs. When Redis is missing, slow or down, reads report
 * "not available" and writes return false, and the caller carries on with PostgreSQL.
 *
 *  - enableOfflineQueue:false -> while disconnected, commands fail immediately instead of queueing up
 *    (a queue would turn an outage into a pile of hanging requests, then a burst when Redis returns).
 *  - commandTimeout           -> a half-dead connection can't stall a request for long either.
 *  - retryStrategy            -> reconnects forever in the background with capped backoff; no restart needed.
 *  - pending invalidations    -> if a DEL fails, we remember the key and refuse to serve it from cache until
 *                                the DEL has gone through (otherwise a stale value could outlive an update).
 */
const stats = { hits: 0, misses: 0, errors: 0, fallbacks: 0, invalidations: 0 };
const pending = new Set();           // keys whose invalidation has not reached Redis yet
let client = null;
let lastErrorLog = 0;

export function initCache(url, { commandTimeout = 250 } = {}) {
  if (client) client.disconnect();
  client = null;
  if (!url) return;
  client = new Redis(url, {
    lazyConnect: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 1000,
    commandTimeout,
    retryStrategy: (times) => Math.min(times * 200, 2000),
  });
  // Without an 'error' listener ioredis would throw on every failed reconnect. Log at most once every 30 s.
  client.on('error', (err) => {
    if (Date.now() - lastErrorLog > 30000) {
      lastErrorLog = Date.now();
      console.warn(`[cache] Redis unavailable (${err.code ?? err.message}); serving from the database until it returns.`);
    }
  });
  client.on('ready', () => {
    console.log('[cache] Redis connected');
    void flushPending();
  });
}

/** 'disabled' (no REDIS_URL) | 'up' | 'down' */
export function cacheStatus() {
  if (!client) return 'disabled';
  return client.status === 'ready' ? 'up' : 'down';
}

export const cacheStats = () => ({ ...stats, pendingInvalidations: pending.size });
export const resetCacheStats = () => { for (const k of Object.keys(stats)) stats[k] = 0; };
export const noteFallback = () => { stats.fallbacks += 1; };

/** -> { ok: true, value: string|null, ttl: number|null }  |  { ok: false } */
export async function cacheGet(key, { count = true } = {}) {
  if (cacheStatus() !== 'up') return { ok: false };
  try {
    const [[e1, value], [e2, ttl]] = await client.multi().get(key).ttl(key).exec();
    if (e1 || e2) throw e1 || e2;
    if (value === null) { if (count) stats.misses += 1; return { ok: true, value: null, ttl: null }; }
    if (count) stats.hits += 1;
    return { ok: true, value, ttl: ttl >= 0 ? ttl : null };
  } catch {
    stats.errors += 1;
    return { ok: false };
  }
}

export async function cacheSet(key, value, ttlSeconds) {
  if (cacheStatus() !== 'up') return false;
  try { await client.set(key, value, 'EX', ttlSeconds); return true; }
  catch { stats.errors += 1; return false; }
}

/** Delete a key. If Redis can't be reached the key is remembered and retried (see flushPending). Returns true when the key is surely gone. */
export async function cacheDel(key) {
  stats.invalidations += 1;
  if (cacheStatus() === 'disabled') return true;           // nothing was ever cached
  try {
    if (cacheStatus() !== 'up') throw new Error('down');
    await client.del(key);
    pending.delete(key);
    return true;
  } catch {
    stats.errors += 1;
    pending.add(key);
    return false;
  }
}

export const hasPendingInvalidation = (key) => pending.has(key);

/** Retry every DEL that failed earlier. Runs when Redis reconnects, and before a read that touches a pending key. */
export async function flushPending() {
  for (const key of [...pending]) {
    try { await client.del(key); pending.delete(key); } catch { /* still down: try again next time */ }
  }
}

export async function cacheClose() {
  if (client) { const c = client; client = null; await c.quit().catch(() => c.disconnect()); }
}

/** Test hook: the raw client, so tests can inspect Redis and inject faults. */
export const rawClient = () => client;
