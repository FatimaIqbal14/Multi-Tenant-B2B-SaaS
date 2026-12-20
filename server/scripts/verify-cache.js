// Redis cache checks: coherency (no stale reads), tenant isolation, and graceful degradation.
// Starts the real API in-process against the REAL Redis and PostgreSQL, and simulates outages with real
// failures (a closed port, a server that accepts connections and never answers).
// Run: npm run test:cache   (database migrated; Redis reachable at REDIS_URL)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';

process.env.SETTINGS_CACHE_TTL_SECONDS = '5';                     // short, so the expiry check is quick (read when env.js loads)
const REDIS_URL = process.env.REDIS_URL;
if (!REDIS_URL) { console.error('REDIS_URL is not set. Start Redis (docker compose up redis) and set REDIS_URL in .env.'); process.exit(1); }

const { app } = await import('../src/app.js');
const cache = await import('../src/cache/redis.js');
const { settingsKey } = await import('../src/settings/service.js');
const { adminPool } = await import('../src/db/admin.js');
const { pool } = await import('../src/db/pool.js');

const DEAD_URL = 'redis://127.0.0.1:1';                          // nothing listens here: connection refused
const server = app.listen(0);
const BASE = `http://127.0.0.1:${server.address().port}/api`;
const tag = crypto.randomBytes(3).toString('hex');
const PASSWORD = 'Password123!';
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 8000) => {
  const start = Date.now();
  for (;;) {
    let v; try { v = await cond(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for: ${what}`);
    await sleep(25);
  }
};

// ------------------------------------------------------------------ helpers
async function call(session, method, path, body) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(session && { Cookie: session.cookie }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, xcache: res.headers.get('x-cache'), json: text ? JSON.parse(text) : null, ms: Date.now() - t0, headers: res.headers };
}
const cookieOf = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
async function newOrg(name) {
  const slug = `${name}-${tag}`;
  const res = await fetch(`${BASE}/auth/onboard`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: `Cache ${name} ${tag}`, slug, name: 'Owner Person', email: `owner@${slug}.test`, password: PASSWORD }),
  });
  assert.equal(res.status, 201, 'onboarding failed');
  const owner = { cookie: cookieOf(res), slug };
  const reg = await fetch(`${BASE}/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, name: 'Plain Member', email: `member@${slug}.test`, password: PASSWORD }),
  });
  assert.equal(reg.status, 201, 'member registration failed');
  const tenantId = (await call(owner, 'GET', '/auth/me')).json.tenant.id;
  return { owner, member: { cookie: cookieOf(reg) }, tenantId, key: settingsKey(tenantId) };
}
const dbRow = async (tenantId) => (await adminPool.query('SELECT settings, timezone, settings_version FROM tenants WHERE id=$1', [tenantId])).rows[0];
const redisGet = async (key) => { const raw = await cache.rawClient().get(key); return raw && JSON.parse(raw); };
const useRedis = async (url) => { cache.initCache(url); if (url === REDIS_URL) await until(() => cache.cacheStatus() === 'up', 'Redis to connect'); };

// database-load counter (each cache miss costs exactly one pooled connection)
let dbLoads = 0;
const realConnect = pool.connect.bind(pool);
pool.connect = async (...a) => { dbLoads += 1; return realConnect(...a); };

await useRedis(REDIS_URL);
const A = await newOrg('alpha');
const B = await newOrg('bravo');
console.log('\nRedis cache checks\n');

// ================================================================== caching basics
await check('first read is a MISS from the database and fills Redis; second read is a HIT (X-Cache header + meta)', async () => {
  const r1 = await call(A.owner, 'GET', '/settings');
  assert.equal(r1.status, 200);
  assert.equal(r1.xcache, 'MISS'); assert.equal(r1.json.meta.source, 'database'); assert.equal(r1.json.meta.cache, 'miss');
  assert.ok(await redisGet(A.key), 'value should now be in Redis');
  const r2 = await call(A.owner, 'GET', '/settings');
  assert.equal(r2.xcache, 'HIT'); assert.equal(r2.json.meta.source, 'cache');
  assert.ok(r2.json.meta.cachedAt && r2.json.meta.expiresInSeconds > 0);
  assert.deepEqual(r2.json.settings, r1.json.settings);
});

await check('a tenant that never saved anything gets complete defaults', async () => {
  const { settings, version } = (await call(A.owner, 'GET', '/settings')).json;
  assert.equal(settings.defaultDurationMinutes, 30); assert.equal(settings.businessHoursStart, '09:00');
  assert.equal(settings.allowOnlineBooking, true); assert.equal(version, 1);
});

await check('cached keys are namespaced per tenant and expire (TTL set)', async () => {
  assert.notEqual(A.key, B.key);
  assert.ok(A.key.includes(A.tenantId));
  const ttl = await cache.rawClient().ttl(A.key);
  assert.ok(ttl > 0 && ttl <= 6, `expected a TTL of about 5 s, got ${ttl}`);
});

// ================================================================== invalidation / coherency
await check('saving invalidates the key; the next read returns the NEW value, and the cached copy equals the database', async () => {
  const up = await call(A.owner, 'PATCH', '/settings', { defaultDurationMinutes: 45, brandColor: '#112233' });
  assert.equal(up.status, 200); assert.equal(up.json.meta.cache, 'invalidated'); assert.equal(up.xcache, 'INVALIDATED');
  assert.equal(await cache.rawClient().exists(A.key), 0, 'key must be gone right after a save');
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.xcache, 'MISS'); assert.equal(r.json.settings.defaultDurationMinutes, 45); assert.equal(r.json.settings.brandColor, '#112233');
  const cached = await redisGet(A.key); const row = await dbRow(A.tenantId);
  assert.deepEqual(cached.settings.defaultDurationMinutes, row.settings.defaultDurationMinutes);
  assert.equal(cached.version, row.settings_version);
});

await check('read-your-writes: 15 save-then-read rounds never return a stale value (cache warm each time)', async () => {
  for (let i = 1; i <= 15; i++) {
    await call(A.owner, 'GET', '/settings');                                    // make sure it is cached
    await call(A.owner, 'PATCH', '/settings', { bufferMinutes: i });
    const r = await call(A.owner, 'GET', '/settings');
    assert.equal(r.json.settings.bufferMinutes, i, `round ${i}: stale value served`);
  }
});

await check('PATCH is partial: untouched settings keep their values; timezone is stored in its column', async () => {
  await call(A.owner, 'PATCH', '/settings', { timezone: 'Asia/Karachi', minNoticeHours: 6 });
  const r = (await call(A.owner, 'GET', '/settings')).json.settings;
  assert.equal(r.timezone, 'Asia/Karachi'); assert.equal(r.minNoticeHours, 6); assert.equal(r.brandColor, '#112233');
  assert.equal((await dbRow(A.tenantId)).timezone, 'Asia/Karachi');
});

await check('a change made behind the API’s back stays hidden while cached (proves the cache), and "purge" reveals it', async () => {
  await call(A.owner, 'GET', '/settings');
  await adminPool.query(`UPDATE tenants SET settings = jsonb_set(settings, '{bufferMinutes}', '77') WHERE id = $1`, [A.tenantId]);
  assert.notEqual((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 77, 'should still be the cached value');
  const p = await call(A.owner, 'POST', '/settings/cache/purge');
  assert.equal(p.status, 200); assert.equal(p.json.purged, true);
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 77);
});

await check('TTL backstop: a stale entry expires by itself and is reloaded from the database', async () => {
  await call(A.owner, 'GET', '/settings');
  await adminPool.query(`UPDATE tenants SET settings = jsonb_set(settings, '{bufferMinutes}', '55') WHERE id = $1`, [A.tenantId]);
  await sleep(6000);
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.xcache, 'MISS'); assert.equal(r.json.settings.bufferMinutes, 55);
});

await check('rejected saves (422 / 403 / 409) do NOT touch the cache', async () => {
  await call(A.owner, 'GET', '/settings');
  const before = await redisGet(A.key);
  assert.equal((await call(A.owner, 'PATCH', '/settings', { defaultDurationMinutes: 1 })).status, 422);
  assert.equal((await call(A.member, 'PATCH', '/settings', { bufferMinutes: 5 })).status, 403);
  assert.equal((await call(A.owner, 'PATCH', '/settings', { bufferMinutes: 5, expectedVersion: 9999 })).status, 409);
  assert.deepEqual(await redisGet(A.key), before, 'entry must be unchanged');
});

await check('validation: bad values, unknown fields, empty body and cross-field rules give field-level 422s', async () => {
  const bad = await call(A.owner, 'PATCH', '/settings', { brandColor: 'red', bufferMinutes: -3, timezone: 'Mars/Base' });
  assert.equal(bad.status, 422); assert.equal(bad.json.error.code, 'VALIDATION_ERROR');
  assert.ok(bad.json.error.fields.brandColor && bad.json.error.fields.bufferMinutes && bad.json.error.fields.timezone);
  assert.equal((await call(A.owner, 'PATCH', '/settings', { tenant_id: B.tenantId })).json.error.fields.tenant_id, 'Unknown field');
  assert.equal((await call(A.owner, 'PATCH', '/settings', {})).status, 422);
  const hours = await call(A.owner, 'PATCH', '/settings', { businessHoursStart: '18:00', businessHoursEnd: '08:00' });
  assert.equal(hours.status, 422); assert.ok(hours.json.error.fields.businessHoursEnd);
});

await check('optimistic locking: a stale expectedVersion gets 409 EDIT_CONFLICT; the right one succeeds', async () => {
  const cur = (await call(A.owner, 'GET', '/settings')).json.version;
  const ok = await call(A.owner, 'PATCH', '/settings', { maxAdvanceDays: 60, expectedVersion: cur });
  assert.equal(ok.status, 200); assert.equal(ok.json.version, cur + 1);
  const conflict = await call(A.owner, 'PATCH', '/settings', { maxAdvanceDays: 10, expectedVersion: cur });
  assert.equal(conflict.status, 409); assert.equal(conflict.json.error.code, 'EDIT_CONFLICT');
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.maxAdvanceDays, 60);
});

await check('8 concurrent saves serialise: version advances by exactly 8 and cache == database afterwards', async () => {
  const start = (await call(A.owner, 'GET', '/settings')).json.version;
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => call(A.owner, 'PATCH', '/settings', { minNoticeHours: 10 + i })));
  assert.ok(rs.every((r) => r.status === 200));
  const after = await call(A.owner, 'GET', '/settings');
  assert.equal(after.json.version, start + 8);
  const row = await dbRow(A.tenantId);
  assert.equal(after.json.settings.minNoticeHours, row.settings.minNoticeHours);
  assert.equal((await redisGet(A.key)).settings.minNoticeHours, row.settings.minNoticeHours);
});

await check('stampede protection: 25 simultaneous cold reads cost ONE database load', async () => {
  await call(A.owner, 'POST', '/settings/cache/purge');
  dbLoads = 0;
  const rs = await Promise.all(Array.from({ length: 25 }, () => call(A.owner, 'GET', '/settings')));
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal(dbLoads, 1, `expected 1 database load, saw ${dbLoads}`);
});

await check('race: a slow read that started BEFORE a save cannot re-cache the old value', async () => {
  await call(A.owner, 'POST', '/settings/cache/purge');
  // Make the next settings SELECT return its (soon to be stale) rows only after 250 ms.
  let armed = true;
  pool.connect = async (...a) => {
    dbLoads += 1;
    const c = await realConnect(...a);
    if (armed) {
      armed = false;
      const q = c.query.bind(c);
      c.query = async (text, ...rest) => {
        const out = await q(text, ...rest);
        if (typeof text === 'string' && text.startsWith('SELECT settings, timezone, settings_version, updated_at')) {
          c.query = q;                                    // one-shot: this connection goes back to the pool unmodified
          await sleep(250);
        }
        return out;
      };
    }
    return c;
  };
  const slowRead = call(A.owner, 'GET', '/settings');
  await sleep(60);
  const save = await call(A.owner, 'PATCH', '/settings', { bufferMinutes: 99 });       // commits while the slow read is in flight
  pool.connect = async (...a) => { dbLoads += 1; return realConnect(...a); };
  assert.equal(save.status, 200);
  await slowRead;
  const cached = await redisGet(A.key);
  assert.ok(!cached || cached.settings.bufferMinutes === 99, 'the old value must not be written to Redis');
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 99);
});

await check('a corrupted cache entry is ignored, deleted and rebuilt from the database', async () => {
  await cache.rawClient().set(A.key, '{not json', 'EX', 60);
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.status, 200); assert.equal(r.xcache, 'MISS');
  assert.equal((await redisGet(A.key)).settings.bufferMinutes, 99);
  await cache.rawClient().set(A.key, JSON.stringify({ version: 1, settings: { bufferMinutes: 1234 } }), 'EX', 60);   // wrong shape
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 99);
});

// ================================================================== tenant isolation
await check('tenant isolation: B never sees A’s values; A’s save leaves B’s cache alone; ?tenantId= is ignored', async () => {
  await call(B.owner, 'GET', '/settings');
  const bBefore = await redisGet(B.key);
  await call(A.owner, 'PATCH', '/settings', { confirmationMessage: `secret-${tag}` });
  assert.deepEqual(await redisGet(B.key), bBefore, 'B’s entry must not be touched by A’s save');
  const b = await call(B.owner, 'GET', `/settings?tenantId=${A.tenantId}`);
  assert.equal(b.json.settings.confirmationMessage, '');
  assert.ok(!JSON.stringify(b.json).includes(`secret-${tag}`));
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.confirmationMessage, `secret-${tag}`);
});

await check('permissions: members can read settings but not change them or see cache controls; anonymous gets 401', async () => {
  assert.equal((await call(A.member, 'GET', '/settings')).status, 200);
  assert.equal((await call(A.member, 'PATCH', '/settings', { bufferMinutes: 1 })).status, 403);
  assert.equal((await call(A.member, 'GET', '/settings/cache-status')).status, 403);
  assert.equal((await call(A.member, 'POST', '/settings/cache/purge')).status, 403);
  assert.equal((await call(null, 'GET', '/settings')).status, 401);
});

await check('cache-status reports Redis up, the entry and counters; responses are Cache-Control: no-store', async () => {
  await call(A.owner, 'GET', '/settings');
  const s = await call(A.owner, 'GET', '/settings/cache-status');
  assert.equal(s.json.redis, 'up'); assert.equal(s.json.degraded, false); assert.equal(s.json.entryCached, true);
  assert.ok(s.json.stats.hits > 0 && s.json.stats.misses > 0);
  assert.equal(s.headers.get('cache-control'), 'no-store');
});

// ================================================================== graceful degradation
await check('Redis DOWN (connection refused): reads and saves still work from PostgreSQL, fast, and are flagged as degraded', async () => {
  await useRedis(DEAD_URL);
  await sleep(100);
  assert.equal(cache.cacheStatus(), 'down');
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.status, 200); assert.equal(r.xcache, 'BYPASS'); assert.equal(r.json.meta.cache, 'bypass'); assert.equal(r.json.meta.source, 'database');
  assert.ok(r.ms < 500, `degraded read took ${r.ms} ms`);
  const w = await call(A.owner, 'PATCH', '/settings', { bufferMinutes: 12 });
  assert.equal(w.status, 200); assert.equal(w.json.meta.cache, 'invalidation-deferred');
  assert.equal((await dbRow(A.tenantId)).settings.bufferMinutes, 12);
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 12);
  const st = await call(A.owner, 'GET', '/settings/cache-status');
  assert.equal(st.status, 200); assert.equal(st.json.redis, 'down'); assert.equal(st.json.degraded, true);
  const h = await call(null, 'GET', '/health');
  assert.equal(h.status, 200); assert.equal(h.json.status, 'degraded'); assert.equal(h.json.database, 'up'); assert.equal(h.json.cache, 'down');
});

await check('no stale data after an outage: a value cached BEFORE the outage is not served after Redis comes back', async () => {
  // Redis (real) still holds the old cached entry for A. We saved bufferMinutes=12 while "partitioned" from it.
  await useRedis(REDIS_URL);
  const stale = await redisGet(A.key);
  assert.ok(stale === null || stale.settings.bufferMinutes !== 12, 'precondition: Redis still holds the pre-outage value (or nothing)');
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.json.settings.bufferMinutes, 12, 'stale pre-outage value was served');
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 12);
});

await check('recovery without a restart: once Redis is back the cache fills and serves HITs again', async () => {
  await call(A.owner, 'POST', '/settings/cache/purge');
  assert.equal((await call(A.owner, 'GET', '/settings')).xcache, 'MISS');
  assert.equal((await call(A.owner, 'GET', '/settings')).xcache, 'HIT');
  assert.equal((await call(null, 'GET', '/health')).json.status, 'ok');
});

await check('Redis HANGS (accepts connections, never answers): requests are not stuck', async () => {
  const black = net.createServer((s) => s.on('data', () => {}));            // swallows everything
  await new Promise((r) => black.listen(0, '127.0.0.1', r));
  await useRedis(`redis://127.0.0.1:${black.address().port}`);
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.status, 200); assert.equal(r.json.meta.cache, 'bypass');
  assert.ok(r.ms < 1500, `took ${r.ms} ms`);
  black.close(); black.unref();
  await useRedis(REDIS_URL);
});

await check('a failed DEL while Redis looks "up" is remembered: the old entry is never served, and is cleaned when DEL works again', async () => {
  await call(A.owner, 'GET', '/settings');                                   // cached with bufferMinutes = 12
  const real = cache.rawClient().del.bind(cache.rawClient());
  cache.rawClient().del = async () => { throw new Error('simulated DEL failure'); };
  const w = await call(A.owner, 'PATCH', '/settings', { bufferMinutes: 31 });
  assert.equal(w.json.meta.cache, 'invalidation-deferred');
  assert.equal((await redisGet(A.key)).settings.bufferMinutes, 12, 'precondition: the stale entry is still in Redis');
  const r = await call(A.owner, 'GET', '/settings');                         // pending key => cache bypassed
  assert.equal(r.json.settings.bufferMinutes, 31); assert.equal(r.json.meta.cache, 'bypass');
  cache.rawClient().del = real;                                              // Redis "recovers"
  const r2 = await call(A.owner, 'GET', '/settings');
  assert.equal(r2.json.settings.bufferMinutes, 31); assert.equal(r2.json.meta.cache, 'miss');
  assert.equal((await redisGet(A.key)).settings.bufferMinutes, 31);
  assert.equal(cache.cacheStats().pendingInvalidations, 0);
});

await check('REDIS_URL unset: the app runs exactly as before (cache "disabled")', async () => {
  await cache.cacheClose(); cache.initCache(undefined);
  assert.equal(cache.cacheStatus(), 'disabled');
  const r = await call(A.owner, 'GET', '/settings');
  assert.equal(r.status, 200); assert.equal(r.xcache, 'DISABLED');
  const w = await call(A.owner, 'PATCH', '/settings', { bufferMinutes: 3 });
  assert.equal(w.status, 200); assert.equal(w.xcache, 'DISABLED');
  assert.equal((await call(A.owner, 'GET', '/settings')).json.settings.bufferMinutes, 3);
  assert.equal((await call(null, 'GET', '/health')).json.cache, 'disabled');
  await useRedis(REDIS_URL);
});

// ------------------------------------------------------------------ cleanup
await adminPool.query('DELETE FROM tenants WHERE id = ANY($1)', [[A.tenantId, B.tenantId]]);
await cache.rawClient().del(A.key, B.key);
await cache.cacheClose();
server.close();
await pool.end(); await adminPool.end();

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) FAILED\n` : `\nAll ${results.length} cache checks passed ✅\n`);
process.exit(failed ? 1 : 0);
