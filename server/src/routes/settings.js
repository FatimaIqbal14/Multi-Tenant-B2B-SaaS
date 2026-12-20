import { asyncRouter } from '../lib/asyncRouter.js';
import { HttpError } from '../lib/httpError.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { cacheGet, cacheStats, cacheStatus } from '../cache/redis.js';
import { env } from '../config/env.js';
import { getSettings, invalidateSettings, settingsKey, updateSettings } from '../settings/service.js';
import { patchSchema } from '../settings/schema.js';

const router = asyncRouter();
router.use(requireAuth);
// Responses are per-tenant and change when an admin saves: browsers and proxies must never reuse them.
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

const only = (...roles) => (req, _res, next) =>
  roles.includes(req.auth.role) ? next() : next(new HttpError(403, `Only an organization ${roles.join(' or ')} can do that.`));

const CACHE_HEADER = { hit: 'HIT', miss: 'MISS', bypass: 'BYPASS', disabled: 'DISABLED', invalidated: 'INVALIDATED', 'invalidation-deferred': 'INVALIDATION-DEFERRED' };
const send = (res, { data, meta }, status = 200) => {
  res.setHeader('X-Cache', CACHE_HEADER[meta.cache]);        // easy to see in the browser's network tab or with curl -i
  res.status(status).json({ ...data, meta });
};

// Any signed-in member can read (booking screens need the defaults); only owners/admins can change.
router.get('/', async (req, res) => send(res, await getSettings(req.auth.tenantId)));

router.patch('/', only('owner', 'admin'), validate(patchSchema), async (req, res) =>
  send(res, await updateSettings(req.auth.tenantId, req.body)));

/** Live cache health for the admin page. Never fails because Redis is down: "down" is a valid answer. */
router.get('/cache-status', only('owner', 'admin'), async (req, res) => {
  const redis = cacheStatus();
  const probe = redis === 'up' ? await cacheGet(settingsKey(req.auth.tenantId), { count: false }) : { ok: false };
  res.json({
    redis,                                              // 'up' | 'down' | 'disabled'
    degraded: redis === 'down',                         // configured but unreachable: requests are using PostgreSQL
    entryCached: probe.ok ? probe.value !== null : null,
    expiresInSeconds: probe.ok ? probe.ttl : null,
    ttlSeconds: env.SETTINGS_CACHE_TTL_SECONDS,
    stats: cacheStats(),                                // process-wide counters; contain no tenant data
  });
});

/** "Refresh from database": drop THIS tenant's cached copy (the key is derived from the session, never from the request). */
router.post('/cache/purge', only('owner', 'admin'), async (req, res) => {
  const purged = await invalidateSettings(req.auth.tenantId);
  res.json({ purged, redis: cacheStatus() });
});

export default router;
