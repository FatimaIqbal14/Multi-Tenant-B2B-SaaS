import { env } from '../config/env.js';
import { withTenant } from '../db/pool.js';
import { HttpError } from '../lib/httpError.js';
import {
  cacheDel, cacheGet, cacheSet, cacheStatus, flushPending, hasPendingInvalidation, noteFallback,
} from '../cache/redis.js';
import { SETTING_KEYS, crossFieldErrors, normalize } from './schema.js';

/**
 * Cache-aside for tenant settings:
 *   read  : Redis -> (miss) PostgreSQL -> fill Redis
 *   write : PostgreSQL (source of truth, in a transaction) -> THEN delete the Redis key
 *
 * Why delete instead of overwrite? Two admins saving at the same moment could write to Redis in the opposite order
 * from the database commits and leave an old value cached. Deleting is order-independent: whoever reads next
 * reloads the committed truth.
 */

const ttl = () => env.SETTINGS_CACHE_TTL_SECONDS;
// +/-10% jitter so keys created together don't all expire (and stampede the database) in the same second.
const jitteredTtl = () => Math.round(ttl() * (0.9 + Math.random() * 0.2));

/** The tenant id ALWAYS comes from the verified session, never from the request, and is part of the key. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function settingsKey(tenantId) {
  if (!UUID.test(tenantId)) throw new Error('settingsKey: tenantId must be a UUID');
  return `slotwise:v1:tenant:${tenantId.toLowerCase()}:settings`;
}

// In-process bookkeeping for the two races a cache has to survive.
const inflight = new Map();      // key -> Promise  (single-flight: N concurrent misses = 1 database query)
const generation = new Map();    // key -> number   (bumped on every invalidation)
const gen = (key) => generation.get(key) ?? 0;
const bump = (key) => generation.set(key, gen(key) + 1);

async function loadFromDb(tenantId) {
  return withTenant(tenantId, async (db) => {
    const { rows } = await db.query('SELECT settings, timezone, settings_version, updated_at FROM tenants WHERE id = $1', [tenantId]);
    if (!rows[0]) throw new HttpError(404, 'Organization not found.');
    return toEntry(rows[0]);
  });
}

const toEntry = (r) => ({
  settings: normalize(r.settings, r.timezone),
  version: r.settings_version,
  updatedAt: r.updated_at.toISOString(),
});

/**
 * @returns {{ data: {settings, version, updatedAt},
 *             meta: { source: 'cache'|'database', cache: 'hit'|'miss'|'bypass'|'disabled', cachedAt?: string, expiresInSeconds?: number, ttlSeconds: number } }}
 *   `cache` explains what happened: hit = served from Redis; miss = Redis was fine but empty, so we loaded and filled it;
 *   bypass = Redis is configured but unavailable, so this request went straight to PostgreSQL (degraded); disabled = no Redis configured.
 */
export async function getSettings(tenantId) {
  const key = settingsKey(tenantId);
  const status = cacheStatus();
  const base = { ttlSeconds: ttl() };

  if (status === 'disabled') return { data: await loadFromDb(tenantId), meta: { ...base, source: 'database', cache: 'disabled' } };

  // A DEL that failed earlier must succeed before we trust this key again, otherwise skip the cache entirely.
  if (hasPendingInvalidation(key)) {
    await flushPending();
    if (hasPendingInvalidation(key)) {
      noteFallback();
      return { data: await loadFromDb(tenantId), meta: { ...base, source: 'database', cache: 'bypass' } };
    }
  }

  const hit = await cacheGet(key);
  if (!hit.ok) {
    noteFallback();
    return { data: await loadFromDb(tenantId), meta: { ...base, source: 'database', cache: 'bypass' } };   // graceful degradation
  }
  if (hit.value !== null) {
    const entry = parseEntry(hit.value);
    if (entry) {
      const { cachedAt, ...data } = entry;
      return { data, meta: { ...base, source: 'cache', cache: 'hit', cachedAt, expiresInSeconds: hit.ttl ?? undefined } };
    }
    await cacheDel(key);                                    // unreadable or tampered value: drop it and reload
  }

  // Miss: single-flight the database load, and only fill the cache if nobody invalidated it while we were loading.
  let flight = inflight.get(key);
  if (!flight) {
    const startedAt = gen(key);
    flight = (async () => {
      const data = await loadFromDb(tenantId);
      if (gen(key) === startedAt) await cacheSet(key, JSON.stringify({ ...data, cachedAt: new Date().toISOString() }), jitteredTtl());
      return data;
    })().finally(() => inflight.delete(key));
    inflight.set(key, flight);
  }
  return { data: await flight, meta: { ...base, source: 'database', cache: 'miss' } };
}

function parseEntry(raw) {
  try {
    const e = JSON.parse(raw);
    const ok = e && typeof e.version === 'number' && typeof e.updatedAt === 'string' && typeof e.cachedAt === 'string'
      && e.settings && SETTING_KEYS.every((k) => k in e.settings);
    return ok ? e : null;
  } catch { return null; }
}

/** Drop this tenant's cached settings. Returns true when Redis confirmed (or there is no Redis). */
export async function invalidateSettings(tenantId) {
  const key = settingsKey(tenantId);
  bump(key);
  inflight.delete(key);
  return cacheDel(key);
}

/**
 * Apply a partial update. Runs in one transaction with the row locked (FOR UPDATE), so concurrent saves queue up
 * instead of interleaving. `expectedVersion` (optional) turns it into compare-and-swap.
 */
export async function updateSettings(tenantId, patch) {
  const { expectedVersion, ...changes } = patch;

  const data = await withTenant(tenantId, async (db) => {
    const { rows } = await db.query('SELECT settings, timezone, settings_version FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]);
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Organization not found.');
    if (expectedVersion !== undefined && expectedVersion !== row.settings_version) {
      throw new HttpError(409, 'Someone else changed these settings while you were editing. Your changes were not saved.', undefined, 'EDIT_CONFLICT');
    }

    const merged = { ...normalize(row.settings, row.timezone), ...changes };
    const bad = crossFieldErrors(merged);
    if (Object.keys(bad).length) throw new HttpError(422, 'Please fix the highlighted fields.', bad);

    const { timezone, ...jsonSettings } = merged;
    const upd = await db.query(
      `UPDATE tenants SET settings = $2::jsonb, timezone = $3, settings_version = settings_version + 1
        WHERE id = $1 RETURNING settings, timezone, settings_version, updated_at`,
      [tenantId, JSON.stringify(jsonSettings), timezone]);
    return toEntry(upd.rows[0]);
  });

  // The database has committed. Only now is it safe to drop the cached copy (never before: a reader could re-cache the old row).
  const invalidated = await invalidateSettings(tenantId);
  return { data, meta: { cache: cacheStatus() === 'disabled' ? 'disabled' : invalidated ? 'invalidated' : 'invalidation-deferred', ttlSeconds: ttl() } };
}
