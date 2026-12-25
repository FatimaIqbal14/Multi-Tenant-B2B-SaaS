import { asyncRouter } from '../lib/asyncRouter.js';
import { withTenant } from '../db/pool.js';
import { HttpError } from '../lib/httpError.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { settingsPatchSchema } from '../settings/schema.js';
import { updateSettings } from '../settings/store.js';
import { settingsCache } from '../cache/index.js';

const router = asyncRouter();
router.use(requireAuth);

const adminsOnly = (req, _res, next) =>
  ['owner', 'admin'].includes(req.auth.role) ? next() : next(new HttpError(403, 'Only an organization owner or admin can change settings.'));

// What the response header tells you: HIT (Redis), MISS (database, now cached), BYPASS (Redis down, database used), DISABLED (no Redis configured).
const X_CACHE = { cache: 'HIT', database: 'MISS', 'database-fallback': 'BYPASS', 'database-uncached': 'DISABLED' };

// ---- read: any member (the booking form needs the defaults) -----------------------------------------------
router.get('/', async (req, res) => {
  const result = await settingsCache.get(req.auth.tenantId);
  res.set('X-Cache', X_CACHE[result.source]).json({
    settings: result.settings,
    cache: { source: result.source, hit: result.source === 'cache', cachedAt: result.cachedAt, ttlSeconds: result.ttlSeconds },
  });
});

// ---- write: owner/admin. DB first, then the cache is updated; both outcomes are reported to the UI ---------
router.patch('/', adminsOnly, validate(settingsPatchSchema), async (req, res) => {
  const { tenantId, userId } = req.auth;
  const { rows: [actor] } = await withTenant(tenantId, (db) => db.query('SELECT name FROM users WHERE id = $1', [userId]));

  const settings = await updateSettings(tenantId, req.body, actor?.name ?? 'Unknown');   // committed (source of truth)
  const write = await settingsCache.afterWrite(tenantId, settings);                      // then the cache

  res.set('X-Cache', write.refreshed ? 'REFRESHED' : 'INVALIDATE-QUEUED').json({
    settings,
    cache: { refreshed: write.refreshed, invalidationQueued: write.invalidationQueued, redis: write.redis },
  });
});

// ---- cache inspector + manual purge (owner/admin) ---------------------------------------------------------
router.get('/cache', adminsOnly, async (req, res) => {
  res.json(await settingsCache.inspect(req.auth.tenantId));        // answers even when Redis is down (reports it)
});

router.delete('/cache', adminsOnly, async (req, res) => {
  res.json(await settingsCache.invalidate(req.auth.tenantId));     // 200 either way; `purged: false` + redis: "down" if unreachable
});

export default router;
