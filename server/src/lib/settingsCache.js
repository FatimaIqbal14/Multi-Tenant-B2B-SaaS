import { safe, redisState } from './redis.js';
import { env } from '../config/env.js';

/**
 * Tenant-settings cache: Redis in front of PostgreSQL ("cache-aside" reads, "write-through" updates).
 *
 *   READ   GET key ── hit ──> return it                                   (X-Cache: HIT)
 *                  ── miss ─> load from PostgreSQL, SET with a TTL        (X-Cache: MISS)
 *                  ── Redis down/slow/corrupt ─> load from PostgreSQL     (X-Cache: BYPASS)
 *
 *   WRITE  commit to PostgreSQL FIRST (the source of truth), then push the new copy into Redis.
 *          If Redis can't take it, remember the tenant in `pending` and delete the key as soon as Redis is back,
 *          before any cached copy of that tenant can be served again.
 *
 * Why every entry carries `version`: the guard script below refuses to replace a NEWER cached copy with an
 * OLDER one. That closes the classic race where a slow reader loads version 4, an admin saves version 5, and
 * the reader then writes its stale version 4 over it.
 *
 * Four layers keep the cache coherent: (1) write-through on every save, (2) the version guard,
 * (3) pending invalidations for writes Redis missed, (4) a TTL as the final safety net.
 */

// KEYS[1] = cache key, ARGV = payload, version, ttl seconds. Returns 1 if stored, 0 if a newer version was already there.
export const SET_IF_NEWER = `
local cur = redis.call('GET', KEYS[1])
if cur then
  local ok, obj = pcall(cjson.decode, cur)
  if ok and type(obj) == 'table' and tonumber(obj.version) and tonumber(obj.version) > tonumber(ARGV[2]) then
    return 0
  end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[3]))
return 1
`;

/** Namespaced per tenant AND versioned by key layout ("v1"), so a future format change can't read old entries. */
export const settingsKey = (tenantId) => `slotwise:v1:tenant:${tenantId}:settings`;

export function createSettingsCache({
  run = safe, state = redisState, ttlSeconds = env.SETTINGS_CACHE_TTL_SECONDS,
  random = Math.random, now = Date.now,
} = {}) {
  const stats = { hits: 0, misses: 0, bypasses: 0, writes: 0, invalidations: 0, staleRejected: 0, errors: 0, corrupt: 0 };
  /** tenantId -> true: a write/invalidate that Redis could not take. Cleared by a successful DEL. */
  const pending = new Map();

  // +-10% so thousands of tenants cached at the same moment don't all expire (and stampede the DB) together.
  const ttlWithJitter = () => Math.max(1, Math.round(ttlSeconds * (0.9 + random() * 0.2)));

  /** Retry deleting keys Redis missed earlier. True when this tenant has nothing left outstanding. */
  async function settlePending(tenantId) {
    if (!pending.has(tenantId)) return true;
    const r = await run((c) => c.del(settingsKey(tenantId)));
    if (r.ok) { pending.delete(tenantId); stats.invalidations++; return true; }
    return false;
  }

  const info = (status, extra = {}) => ({ status, redis: state(), ttlSeconds: null, cachedAt: null, ...extra });

  function parse(raw) {
    try {
      const o = JSON.parse(raw);
      if (o && typeof o === 'object' && Number.isInteger(o.version) && o.settings && typeof o.settings === 'object') return o;
    } catch { /* fall through */ }
    return null;
  }

  async function populate(tenantId, entry) {
    const cachedAt = now();
    const ttl = ttlWithJitter();
    const payload = JSON.stringify({ ...entry, cachedAt, expiresAt: cachedAt + ttl * 1000 });
    const r = await run((c) => c.eval(SET_IF_NEWER, 1, settingsKey(tenantId), payload, String(entry.version), String(ttl)));
    if (!r.ok) { stats.errors++; return { stored: false, ttl: null, cachedAt: null }; }
    if (Number(r.value) === 0) { stats.staleRejected++; return { stored: false, ttl: null, cachedAt: null }; }
    stats.writes++;
    return { stored: true, ttl, cachedAt };
  }

  /**
   * Read-through. `loader()` must return { version, updatedAt, settings } from PostgreSQL.
   * `fresh: true` skips the cache read (the UI's "read the database" fallback and the admin "refresh" button) but
   * still repopulates Redis when it is available.
   */
  async function get(tenantId, loader, { fresh = false } = {}) {
    let redisOk = state() === 'up';

    if (redisOk && !(await settlePending(tenantId))) redisOk = false;   // outstanding invalidation we can't clear: don't trust Redis

    if (redisOk && !fresh) {
      const r = await run((c) => c.get(settingsKey(tenantId)));
      if (!r.ok) { stats.errors++; redisOk = false; }
      else if (r.value) {
        const entry = parse(r.value);
        if (entry) {
          stats.hits++;
          const { version, updatedAt, settings, cachedAt, expiresAt } = entry;
          return {
            version, updatedAt, settings,
            cache: info('HIT', { cachedAt: new Date(cachedAt).toISOString(), ttlSeconds: Math.max(0, Math.round((expiresAt - now()) / 1000)) }),
          };
        }
        stats.corrupt++;                                                 // unreadable payload: drop it and rebuild
        await run((c) => c.del(settingsKey(tenantId)));
      }
    }

    const entry = await loader();                                        // PostgreSQL: the source of truth

    if (!redisOk) { stats.bypasses++; return { ...entry, cache: info('BYPASS') }; }

    const p = await populate(tenantId, entry);
    if (!p.stored && state() !== 'up') { stats.bypasses++; return { ...entry, cache: info('BYPASS') }; }
    if (!fresh) stats.misses++;
    return {
      ...entry,
      cache: info(fresh ? 'REFRESH' : 'MISS', p.stored ? { cachedAt: new Date(p.cachedAt).toISOString(), ttlSeconds: p.ttl } : {}),
    };
  }

  /** Write-through after a successful database commit. Never throws. */
  async function store(tenantId, entry) {
    if (state() === 'disabled') return info('BYPASS');
    const p = await populate(tenantId, entry);
    if (p.stored) return info('UPDATED', { cachedAt: new Date(p.cachedAt).toISOString(), ttlSeconds: p.ttl });
    // Not stored: Redis already holds something newer (fine), or Redis failed. Make sure no OLDER copy can survive.
    if (await ensureNotStale(tenantId, entry.version)) return info('UPDATED');
    pending.set(tenantId, true);
    return info('PENDING_INVALIDATION');
  }

  /** After a failed write-through: make sure Redis does not still hold an OLDER copy. True = safe. */
  async function ensureNotStale(tenantId, version) {
    const r = await run((c) => c.get(settingsKey(tenantId)));
    if (!r.ok) return false;                    // can't even look: treat as unsafe
    if (!r.value) return true;                  // nothing cached: safe
    const cur = parse(r.value);
    if (cur && cur.version >= version) return true;   // already as new (or newer): safe
    const d = await run((c) => c.del(settingsKey(tenantId)));
    if (d.ok) { stats.invalidations++; return true; }
    return false;
  }

  /** Drop the cached copy (admin "refresh from database", or a manual fix). Never throws. */
  async function invalidate(tenantId) {
    const r = await run((c) => c.del(settingsKey(tenantId)));
    if (r.ok) { pending.delete(tenantId); stats.invalidations++; return { invalidated: true, redis: state() }; }
    stats.errors++;
    pending.set(tenantId, true);
    return { invalidated: false, redis: state() };
  }

  /** Look at this tenant's cached copy WITHOUT touching the hit/miss counters (for the status card). */
  async function peek(tenantId) {
    const r = await run((c) => c.get(settingsKey(tenantId)));
    if (!r.ok) return { available: false, cached: false };
    const entry = r.value ? parse(r.value) : null;
    return entry
      ? { available: true, cached: true, version: entry.version, ttlSeconds: Math.max(0, Math.round((entry.expiresAt - now()) / 1000)), cachedAt: new Date(entry.cachedAt).toISOString() }
      : { available: true, cached: false };
  }

  function snapshot() {
    const reads = stats.hits + stats.misses + stats.bypasses;
    return {
      ...stats,
      hitRate: reads ? Math.round((stats.hits / reads) * 1000) / 10 : null,
      pendingInvalidations: pending.size,
      configuredTtlSeconds: ttlSeconds,
    };
  }

  return { get, store, invalidate, peek, snapshot, _pending: pending };
}

export const settingsCache = createSettingsCache();
