import { CacheUnavailable } from './redis.js';

/**
 * Atomic compare-and-set: store the new value only if the cache doesn't already hold a NEWER version of it.
 * This is what stops a slow reader (who loaded version 5 from the database) from overwriting version 6
 * that a writer cached a moment later.
 */
const SET_IF_NEWER = `
local current = redis.call('GET', KEYS[1])
if current then
  local version = cjson.decode(current).version
  if version and tonumber(version) > tonumber(ARGV[1]) then return 0 end
end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 1`;

/**
 * Tenant settings cache.
 *
 *  READ   cache-aside: Redis -> (miss) -> PostgreSQL -> fill Redis. Concurrent misses for one tenant share a SINGLE database load.
 *  WRITE  PostgreSQL first (source of truth), then write the new value THROUGH to Redis (version-guarded). If Redis can't be reached,
 *         the key is queued for invalidation and removed the moment Redis is reachable again, before it serves anything.
 *  SAFETY NETS  every entry expires (TTL + jitter, so tenants don't all expire at the same instant), and a version guard means the
 *         cache never goes backwards.
 *  FAILURE  any Redis problem => answer from PostgreSQL. The cache is an accelerator, never a dependency.
 */
export function createSettingsCache({ redis, load, ttlSeconds = 300, jitter = 0.1, namespace = 'slotwise:v1' }) {
  const metrics = {
    hits: 0, misses: 0, fallbacks: 0, uncached: 0, dbLoads: 0, populates: 0,
    staleRejected: 0, invalidations: 0, invalidationFailures: 0, corruptEntries: 0,
  };
  const inflight = new Map();                       // tenantId -> Promise (single-flight)
  const pending = new Set();                        // keys to delete as soon as Redis is back

  const keyOf = (tenantId) => `${namespace}:tenant:${tenantId}:settings`;   // the tenant id is part of the key: no cross-tenant reads
  const ttlWithJitter = () => Math.max(1, Math.round(ttlSeconds * (1 + (Math.random() * 2 - 1) * jitter)));

  redis.defineCommand('setIfNewer', { numberOfKeys: 1, lua: SET_IF_NEWER });
  redis.onReady(async (client) => {                 // runs before the cache is used again after an outage
    if (pending.size === 0) return;
    const keys = [...pending];
    await client.del(...keys);
    keys.forEach((k) => pending.delete(k));
    metrics.invalidations += keys.length;
  });

  const flushPending = () => {                      // opportunistic: also retry whenever we notice Redis is up
    if (pending.size === 0 || redis.status() !== 'up') return;
    const keys = [...pending];
    redis.run((c) => c.del(...keys)).then(() => { keys.forEach((k) => pending.delete(k)); metrics.invalidations += keys.length; }).catch(() => {});
  };

  /** Store a value if it is not older than what is cached. Returns true if written. Throws CacheUnavailable if Redis is down. */
  async function populate(tenantId, settings) {
    const payload = JSON.stringify({ version: settings.version, cachedAt: new Date().toISOString(), settings });
    const written = await redis.run((c) => c.setIfNewer(keyOf(tenantId), settings.version, payload, ttlWithJitter()));
    if (written === 1) metrics.populates += 1; else metrics.staleRejected += 1;
    return written === 1;
  }

  async function readEntry(key) {
    return redis.run(async (c) => {
      const [[getErr, raw], [ttlErr, ttl]] = await c.pipeline().get(key).ttl(key).exec();   // one round trip
      if (getErr) throw getErr;
      if (ttlErr) throw ttlErr;
      return { raw, ttl };
    });
  }

  /** One Redis read: { state: 'hit' | 'miss' | 'unavailable', result?, reason? }. Corrupt values count as misses. */
  async function tryRead(key) {
    if (redis.status() === 'disabled') return { state: 'unavailable', reason: 'disabled' };
    try {
      const { raw, ttl } = await readEntry(key);
      if (raw === null) return { state: 'miss' };
      try {
        const entry = JSON.parse(raw);
        return { state: 'hit', result: { settings: entry.settings, source: 'cache', cachedAt: entry.cachedAt, ttlSeconds: ttl > 0 ? ttl : null } };
      } catch {
        metrics.corruptEntries += 1;                // a garbled value is never served: drop it, treat as a miss
        redis.run((c) => c.del(key)).catch(() => {});
        return { state: 'miss' };
      }
    } catch (err) {
      if (!(err instanceof CacheUnavailable)) throw err;
      return { state: 'unavailable', reason: err.reason };
    }
  }

  /**
   * Fill the cache after a miss. ONE of these runs per tenant at a time, shared by every request that missed
   * (single-flight). It re-checks the cache first ("double-checked"): a request that saw a miss just BEFORE another
   * flight finished must not trigger a second database load.
   */
  async function fill(tenantId, key, knownUnavailable) {
    if (!knownUnavailable) {
      const again = await tryRead(key);
      if (again.state === 'hit') return again.result;
      if (again.state === 'unavailable') knownUnavailable = again.reason;
    }
    metrics.dbLoads += 1;
    const settings = await load(tenantId);          // database errors are real errors: they propagate
    if (knownUnavailable === 'disabled') return { settings, source: 'database-uncached', cachedAt: null, ttlSeconds: null };
    if (knownUnavailable) return { settings, source: 'database-fallback', cachedAt: null, ttlSeconds: null };
    const cachedNow = await populate(tenantId, settings).catch(() => false);
    return { settings, source: 'database', cachedAt: cachedNow ? new Date().toISOString() : null, ttlSeconds: cachedNow ? ttlSeconds : null };
  }

  function fillOnce(tenantId, key, knownUnavailable) {
    let flight = inflight.get(tenantId);
    if (!flight) {
      flight = fill(tenantId, key, knownUnavailable).finally(() => inflight.delete(tenantId));
      inflight.set(tenantId, flight);
    }
    return flight;
  }

  async function get(tenantId) {
    flushPending();
    const key = keyOf(tenantId);
    const first = await tryRead(key);
    if (first.state === 'hit') { metrics.hits += 1; return first.result; }

    const result = await fillOnce(tenantId, key, first.state === 'unavailable' ? first.reason : null);
    if (result.source === 'cache') metrics.hits += 1;                 // another request filled it while we waited
    else if (result.source === 'database') metrics.misses += 1;
    else if (result.source === 'database-fallback') metrics.fallbacks += 1;
    else metrics.uncached += 1;
    return result;
  }

  /** Remove a tenant's entry. If Redis is unreachable, remember to do it as soon as it is back. */
  async function invalidate(tenantId) {
    const key = keyOf(tenantId);
    try {
      const removed = await redis.run((c) => c.del(key));
      pending.delete(key);
      metrics.invalidations += 1;
      return { purged: removed > 0, redis: redis.status(), queued: false };
    } catch {
      if (redis.status() !== 'disabled') { pending.add(key); metrics.invalidationFailures += 1; }
      return { purged: false, redis: redis.status(), queued: pending.has(key) };
    }
  }

  /** Call AFTER the database transaction committed. Write-through; fall back to queued invalidation. */
  async function afterWrite(tenantId, settings) {
    try {
      await populate(tenantId, settings);           // false here just means a newer version is already cached: still coherent
      return { refreshed: true, redis: redis.status(), invalidationQueued: false };
    } catch {
      const result = await invalidate(tenantId);
      return { refreshed: false, redis: redis.status(), invalidationQueued: result.queued };
    }
  }

  async function inspect(tenantId) {
    const key = keyOf(tenantId);
    let entry = null;
    try {
      const { raw, ttl } = await readEntry(key);
      if (raw !== null) { const e = JSON.parse(raw); entry = { version: e.version, cachedAt: e.cachedAt, ttlSeconds: ttl > 0 ? ttl : null }; }
    } catch { /* unreachable or unreadable: reported as "no entry" */ }
    return { redis: redis.snapshot(), key, ttlSecondsConfigured: ttlSeconds, entry, metrics: { ...metrics }, pendingInvalidations: pending.size };
  }

  return { get, afterWrite, invalidate, inspect, populate, keyOf, metrics };
}
