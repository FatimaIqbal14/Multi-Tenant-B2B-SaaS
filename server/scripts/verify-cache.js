// Redis cache checks: coherency (the cache never disagrees with PostgreSQL for long), invalidation, and graceful degradation.
// Run: npm run test:cache   (database migrated + seeded; Redis running for the coherency group, see README)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import Redis from 'ioredis';

process.env.REDIS_URL ??= 'redis://127.0.0.1:6379';
const { app } = await import('../src/app.js');
const { redis, settingsCache } = await import('../src/cache/index.js');
const { createRedisManager, CacheUnavailable } = await import('../src/cache/redis.js');
const { createSettingsCache } = await import('../src/cache/settingsCache.js');
const { loadSettings } = await import('../src/settings/store.js');
const { DEFAULT_BOOKING } = await import('../src/settings/schema.js');
const { adminPool } = await import('../src/db/admin.js');
const { pool } = await import('../src/db/pool.js');

const server = app.listen(0);
const API = `http://127.0.0.1:${server.address().port}/api`;
const tag = crypto.randomBytes(3).toString('hex');
const results = []; let skipped = 0;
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

// Is a real Redis reachable? (The coherency group needs one; the degradation group does not.)
await until(() => redis.status() === 'up', 'redis', 2500).catch(() => {});
const REDIS_UP = redis.status() === 'up';
const raw = REDIS_UP ? new Redis(process.env.REDIS_URL) : null;

const check = async (name, fn, { needsRedis = false } = {}) => {
  if (needsRedis && !REDIS_UP) { skipped += 1; console.log(`  ○ SKIPPED (no Redis): ${name}`); return; }
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
};

// ------------------------------------------------------------------ HTTP helpers
async function login(slug, email) {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, email, password: 'Password123!' }) });
  assert.equal(res.status, 200, `login ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}
const get = (cookie) => call(cookie, 'GET', '/settings');
const patch = (cookie, body) => call(cookie, 'PATCH', '/settings', body);

// ------------------------------------------------------------------ fixtures
const { rows: tenantRows } = await adminPool.query("SELECT id, slug FROM tenants WHERE slug IN ('brightside-dental','northwind-physio','atlas-coworking')");
const T = Object.fromEntries(tenantRows.map((t) => [t.slug, t.id]));
const A = T['brightside-dental']; const B = T['northwind-physio']; const C = T['atlas-coworking'];
const SEED = {
  [A]: { name: 'Brightside Dental', settings: { booking: { defaultDurationMinutes: 45, minNoticeHours: 0, maxDaysAhead: 180, businessHours: { start: '08:00', end: '18:00' } } } },
  [B]: { name: 'Northwind Physio', settings: { booking: { defaultDurationMinutes: 30, businessHours: { start: '08:30', end: '17:30' } } } },
  [C]: { name: 'Atlas Coworking', settings: {} },
};
async function restoreSeed() {
  for (const [id, s] of Object.entries(SEED)) {
    await adminPool.query(`UPDATE tenants SET name = $1, settings = $2, settings_version = 1, settings_updated_at = NULL, settings_updated_by_name = NULL WHERE id = $3`, [s.name, s.settings, id]);
  }
  if (raw) await raw.del(...[A, B, C].map((id) => settingsCache.keyOf(id)));
}
await restoreSeed();

const ownerA = await login('brightside-dental', 'owner@brightside.test');
const adminA = await login('brightside-dental', 'admin@brightside.test');
const memberA = await login('brightside-dental', 'frontdesk@brightside.test');
const ownerB = await login('northwind-physio', 'owner@northwind.test');
const ownerC = await login('atlas-coworking', 'owner@atlas.test');

const cachedEntry = async (id) => { const v = await raw.get(settingsCache.keyOf(id)); return v ? JSON.parse(v) : null; };
/** THE coherency invariant: whatever is cached equals what PostgreSQL says. */
async function assertCoherent(id) {
  const entry = await cachedEntry(id);
  const db = await loadSettings(id);
  if (entry) assert.deepEqual(entry.settings, db, 'cache disagrees with the database');
  return { entry, db };
}
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

console.log('\nCache coherency (needs Redis)\n');

await check('cold read comes from PostgreSQL and fills the cache; the next read is a HIT; both agree with the database', async () => {
  const first = await get(ownerA);
  assert.equal(first.headers.get('x-cache'), 'MISS'); assert.equal(first.json.cache.source, 'database');
  const second = await get(ownerA);
  assert.equal(second.headers.get('x-cache'), 'HIT'); assert.equal(second.json.cache.hit, true);
  assert.deepEqual(second.json.settings, first.json.settings);
  assert.ok(second.json.cache.ttlSeconds > 0 && second.json.cache.ttlSeconds <= 330);
  await assertCoherent(A);
}, { needsRedis: true });

await check('a tenant with no stored settings gets the documented defaults', async () => {
  const r = await get(ownerC);
  assert.deepEqual(r.json.settings.booking, DEFAULT_BOOKING);
  assert.equal(r.json.settings.version, 1);
}, { needsRedis: true });

await check('WRITE-THROUGH: after a save every reader sees the new value immediately, from the cache, and the cache == the database', async () => {
  const before = (await get(ownerA)).json.settings;
  const saved = await patch(ownerA, { expectedVersion: before.version, booking: { defaultDurationMinutes: 20 } });
  assert.equal(saved.status, 200); assert.equal(saved.json.cache.refreshed, true); assert.equal(saved.json.settings.version, before.version + 1);
  for (const who of [ownerA, adminA, memberA]) {
    const r = await get(who);
    assert.equal(r.headers.get('x-cache'), 'HIT');
    assert.equal(r.json.settings.booking.defaultDurationMinutes, 20);
    assert.equal(r.json.settings.version, before.version + 1);
  }
  const { entry } = await assertCoherent(A);
  assert.equal(entry.version, before.version + 1);
}, { needsRedis: true });

await check('VERSION GUARD: a slow reader holding an OLD value cannot overwrite a newer cached one', async () => {
  const stale = await loadSettings(A);                                       // reader loads version n from the database...
  const saved = await patch(ownerA, { booking: { defaultDurationMinutes: 25 } });   // ...a writer commits n+1 and caches it...
  const rejectedBefore = settingsCache.metrics.staleRejected;
  assert.equal(await settingsCache.populate(A, stale), false);               // ...then the slow reader tries to cache n
  assert.equal(settingsCache.metrics.staleRejected, rejectedBefore + 1);
  const { entry } = await assertCoherent(A);
  assert.equal(entry.version, saved.json.settings.version);
  assert.equal(entry.settings.booking.defaultDurationMinutes, 25);
}, { needsRedis: true });

await check('INVALIDATION: purging removes the entry; the next read is a MISS that refills it', async () => {
  const purge = await call(ownerA, 'DELETE', '/settings/cache');
  assert.equal(purge.status, 200); assert.equal(purge.json.purged, true);
  assert.equal(await cachedEntry(A), null);
  assert.equal((await get(ownerA)).headers.get('x-cache'), 'MISS');
  assert.equal((await get(ownerA)).headers.get('x-cache'), 'HIT');
  await assertCoherent(A);
}, { needsRedis: true });

await check('a corrupt cache entry is ignored, counted and repaired (never served, never crashes)', async () => {
  await raw.set(settingsCache.keyOf(A), 'not json {{{');
  const before = settingsCache.metrics.corruptEntries;
  const r = await get(ownerA);
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-cache'), 'MISS');
  assert.equal(settingsCache.metrics.corruptEntries, before + 1);
  await assertCoherent(A);
  assert.ok(await cachedEntry(A), 'repaired');
}, { needsRedis: true });

await check('SINGLE-FLIGHT: 25 simultaneous cold reads cost exactly ONE database load', async () => {
  await call(ownerA, 'DELETE', '/settings/cache');
  const before = settingsCache.metrics.dbLoads;
  const results25 = await Promise.all(Array.from({ length: 25 }, () => get(ownerA)));
  assert.ok(results25.every((r) => r.status === 200));
  assert.equal(new Set(results25.map((r) => JSON.stringify(r.json.settings))).size, 1);
  assert.equal(settingsCache.metrics.dbLoads - before, 1);
}, { needsRedis: true });

await check('two admins saving at the same moment: exactly one wins, the other gets 409, and cache == database == the winner', async () => {
  const { version } = (await get(ownerA)).json.settings;
  const [r1, r2] = await Promise.all([
    patch(ownerA, { expectedVersion: version, booking: { maxDaysAhead: 90 } }),
    patch(adminA, { expectedVersion: version, booking: { maxDaysAhead: 120 } }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  const loser = [r1, r2].find((r) => r.status === 409);
  assert.equal(loser.json.error.code, 'EDIT_CONFLICT');
  const winner = [r1, r2].find((r) => r.status === 200);
  const { entry, db } = await assertCoherent(A);
  assert.equal(db.booking.maxDaysAhead, winner.json.settings.booking.maxDaysAhead);
  assert.equal(entry.version, version + 1);
}, { needsRedis: true });

await check('TENANT ISOLATION: separate keys; changing one tenant never touches another’s entry; nothing leaks across', async () => {
  await get(ownerB);
  const before = await raw.get(settingsCache.keyOf(B));
  assert.notEqual(settingsCache.keyOf(A), settingsCache.keyOf(B));
  assert.ok(settingsCache.keyOf(B).includes(B) && !settingsCache.keyOf(B).includes(A));
  await patch(ownerA, { general: { name: 'Brightside Dental (renamed)' } });
  assert.equal(await raw.get(settingsCache.keyOf(B)), before, 'B’s cached entry must be untouched');
  const b = (await get(ownerB)).json.settings;
  assert.equal(b.general.name, 'Northwind Physio');
  assert.equal(b.booking.businessHours.start, '08:30');
  await assertCoherent(A); await assertCoherent(B);
}, { needsRedis: true });

await check('permissions and validation: rejected writes change nothing (version and cache stay put)', async () => {
  const before = (await get(ownerA)).json.settings;
  assert.equal((await get(memberA)).status, 200);                                    // members can read (booking form defaults)
  assert.equal((await patch(memberA, { booking: { maxDaysAhead: 10 } })).status, 403);   // but not write
  assert.equal((await call(memberA, 'GET', '/settings/cache')).status, 403);
  const bad = [
    [{ general: { timezone: 'Mars/Olympus' } }, 'general.timezone'],
    [{ booking: { businessHours: { end: '07:00' } } }, 'booking.businessHours.end'],     // closes before it opens (opens 08:00)
    [{ booking: { defaultDurationMinutes: 2 } }, 'booking.defaultDurationMinutes'],
    [{ booking: { maxDaysAhead: 5000 } }, 'booking.maxDaysAhead'],
    [{ general: { name: 'x' } }, 'general.name'],
    [{ booking: { tenant_id: 'evil' } }, 'booking'],
  ];
  for (const [body, field] of bad) {
    const r = await patch(ownerA, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.ok(Object.keys(r.json.error.fields).some((k) => k === field || k.startsWith(field)), `${field} in ${JSON.stringify(r.json.error.fields)}`);
  }
  assert.equal((await patch(ownerA, {})).status, 422);
  assert.equal((await patch(ownerA, { expectedVersion: 1, booking: { maxDaysAhead: 10 } })).json.error.code, 'EDIT_CONFLICT');
  const after = (await get(ownerA)).json.settings;
  assert.deepEqual(after, before);
  await assertCoherent(A);
}, { needsRedis: true });

await check('TTL: entries expire by themselves, with jitter so tenants do not all expire at the same instant', async () => {
  const short = createSettingsCache({ redis, load: loadSettings, ttlSeconds: 2, jitter: 0.5, namespace: `slotwise:test:${tag}` });
  assert.equal((await short.get(A)).source, 'database');
  assert.equal((await short.get(A)).source, 'cache');
  await sleep(3400);                                                                  // longest possible TTL is 2 * 1.5 = 3 s
  assert.equal((await short.get(A)).source, 'database');                              // expired -> refilled from PostgreSQL

  const spread = createSettingsCache({ redis, load: loadSettings, ttlSeconds: 20, jitter: 0.1, namespace: `slotwise:test:${tag}-spread` });
  const ttls = [];
  for (let i = 0; i < 30; i += 1) {
    const id = crypto.randomUUID();
    await spread.populate(id, { version: 1 });
    ttls.push(await raw.ttl(spread.keyOf(id)));
    await raw.del(spread.keyOf(id));
  }
  assert.ok(Math.min(...ttls) >= 18 && Math.max(...ttls) <= 22, `ttls out of range: ${ttls}`);
  assert.ok(new Set(ttls).size > 1, 'TTLs must not all be identical');
  await raw.del(short.keyOf(A));
}, { needsRedis: true });

await check('the booking rules come from the cached settings and change the moment settings change (and idempotent replays are not re-judged)', async () => {
  const booking = (days, over = {}) => ({ title: `Rules ${tag}`, clientName: 'Rules Test', startsAt: inDays(days), endsAt: new Date(Date.parse(inDays(days)) + 3_600_000).toISOString(), ...over });
  const post = (body, key = crypto.randomUUID()) => call(ownerC, 'POST', '/bookings', body, { 'Idempotency-Key': key });
  const made = [];
  try {
    assert.equal((await patch(ownerC, { booking: { maxDaysAhead: 30 } })).status, 200);
    const tooFar = await post(booking(60));
    assert.equal(tooFar.status, 422); assert.match(tooFar.json.error.fields.startsAt, /at most 30 days ahead/);
    const keyOk = crypto.randomUUID();
    const original = booking(10);                                                      // keep the exact body: a replay must be byte-identical
    const ok = await post(original, keyOk); assert.equal(ok.status, 201); made.push(ok.json.id);

    assert.equal((await patch(ownerC, { booking: { minNoticeHours: 48 } })).status, 200);
    const tooSoon = await post(booking(1));
    assert.equal(tooSoon.status, 422); assert.match(tooSoon.json.error.fields.startsAt, /at least 48 hours notice/);
    const fine = await post(booking(5)); assert.equal(fine.status, 201); made.push(fine.json.id);
    const resched = await call(ownerC, 'PATCH', `/bookings/${fine.json.id}`, { startsAt: inDays(1), endsAt: new Date(Date.parse(inDays(1)) + 3_600_000).toISOString() });
    assert.equal(resched.status, 422);                                                 // rescheduling obeys the rules too

    assert.equal((await patch(ownerC, { booking: { maxDaysAhead: 5, minNoticeHours: 0 } })).status, 200);   // booking #1 (10 days out) now violates the rules...
    const replay = await post(original, keyOk);                                       // ...but a retry of the SAME request is a replay, not a new decision
    assert.equal(replay.status, 201); assert.equal(replay.json.id, ok.json.id); assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  } finally {
    if (made.length) await adminPool.query('DELETE FROM bookings WHERE id = ANY($1)', [made]);
  }
}, { needsRedis: true });

console.log('\nGraceful degradation (Redis down)\n');

await check('SIMULATED OUTAGE: reads fall back to PostgreSQL (BYPASS), writes still succeed, status endpoints and bookings keep working', async () => {
  redis.simulateOutage(true);
  try {
    const fallbacksBefore = settingsCache.metrics.fallbacks;
    const read = await get(ownerA);
    assert.equal(read.status, 200); assert.equal(read.headers.get('x-cache'), 'BYPASS'); assert.equal(read.json.cache.source, 'database-fallback');
    assert.deepEqual(read.json.settings, await loadSettings(A));
    assert.equal(settingsCache.metrics.fallbacks, fallbacksBefore + 1);

    const saved = await patch(ownerA, { booking: { defaultDurationMinutes: 40 } });  // the database write is NOT blocked by the cache
    assert.equal(saved.status, 200); assert.equal(saved.json.cache.refreshed, false); assert.equal(saved.json.cache.invalidationQueued, true);
    assert.equal((await loadSettings(A)).booking.defaultDurationMinutes, 40);

    const status = await call(ownerA, 'GET', '/settings/cache');
    assert.equal(status.status, 200); assert.equal(status.json.redis.status, 'down'); assert.ok(status.json.pendingInvalidations >= 1);
    const purge = await call(ownerA, 'DELETE', '/settings/cache');
    assert.equal(purge.status, 200); assert.equal(purge.json.purged, false); assert.equal(purge.json.redis, 'down');

    const book = await call(ownerA, 'POST', '/bookings', { title: `Outage ${tag}`, clientName: 'Outage', startsAt: inDays(3), endsAt: new Date(Date.parse(inDays(3)) + 3_600_000).toISOString() }, { 'Idempotency-Key': crypto.randomUUID() });
    assert.equal(book.status, 201);                                                    // booking rules still enforced, from PostgreSQL
    await adminPool.query('DELETE FROM bookings WHERE id = $1', [book.json.id]);

    const health = await (await fetch(`${API}/health`)).json();
    assert.deepEqual(health, { status: 'ok', redis: 'down' });                         // API stays healthy: Redis is an accelerator
  } finally { redis.simulateOutage(false); }
});

await check('NO STALE READS AFTER AN OUTAGE: a write made while Redis was unreachable removes the old cached copy on recovery', async () => {
  await call(ownerA, 'DELETE', '/settings/cache');
  await get(ownerA); await get(ownerA);                                                // warm: version n is cached
  const n = (await cachedEntry(A)).version;
  redis.simulateOutage(true);
  const saved = await patch(ownerA, { booking: { defaultDurationMinutes: 55 } });      // Redis "down": DB gets n+1, the old copy still sits in Redis
  assert.equal(saved.json.cache.refreshed, false);
  assert.equal((await cachedEntry(A)).version, n, 'precondition: Redis still physically holds the OLD value');
  redis.simulateOutage(false);                                                         // Redis is back
  const r = await get(ownerA);
  assert.equal(r.json.settings.version, n + 1, 'must not serve the stale cached copy');
  assert.equal(r.json.settings.booking.defaultDurationMinutes, 55);
  await assertCoherent(A);
}, { needsRedis: true });

await check('CIRCUIT BREAKER: after repeated failures Redis is skipped instantly, then probed again after the cool-down', async () => {
  const m = createRedisManager({ url: process.env.REDIS_URL, breakerFailures: 3, breakerOpenMs: 300, log: { info() {}, warn() {}, error() {} } });
  try {
    await until(() => m.status() === 'up', 'manager up', 3000).catch(() => {});
    if (m.status() !== 'up') { skipped += 1; console.log('    (no Redis: breaker group runs against a dead server below)'); return; }
    for (let i = 0; i < 3; i += 1) await assert.rejects(m.run(async () => { throw new Error('boom'); }), CacheUnavailable);
    assert.equal(m.status(), 'down');
    const t = Date.now();
    await assert.rejects(m.run(async (c) => c.ping()), /circuit open/);               // rejected without touching Redis
    assert.ok(Date.now() - t < 20);
    await sleep(350);
    assert.equal(await m.run((c) => c.ping()), 'PONG');                               // half-open probe succeeds -> closed again
    assert.equal(m.status(), 'up');
  } finally { m.close(); }
});

await check('REDIS NEVER REACHABLE: 30 reads all answer from PostgreSQL, each fast (no per-request waiting)', async () => {
  const dead = createRedisManager({ url: 'redis://127.0.0.1:1', log: { info() {}, warn() {}, error() {} } });
  const cache = createSettingsCache({ redis: dead, load: loadSettings, namespace: `slotwise:test:${tag}-dead` });
  try {
    let slowest = 0;
    for (let i = 0; i < 30; i += 1) {
      const t = Date.now();
      const r = await cache.get(A);
      slowest = Math.max(slowest, Date.now() - t);
      assert.equal(r.source, 'database-fallback'); assert.equal(r.settings.general.name.startsWith('Brightside'), true);
    }
    assert.ok(slowest < 400, `slowest read took ${slowest} ms`);
    assert.equal(dead.snapshot().status, 'down'); assert.ok(dead.snapshot().lastError);
    assert.equal((await cache.afterWrite(A, await loadSettings(A))).refreshed, false);   // writes degrade too, they don't throw
  } finally { dead.close(); }
});

await check('CACHING DISABLED (no REDIS_URL): everything works and says so', async () => {
  const off = createRedisManager({});
  const cache = createSettingsCache({ redis: off, load: loadSettings, namespace: `slotwise:test:${tag}-off` });
  const r = await cache.get(A);
  assert.equal(r.source, 'database-uncached'); assert.equal(off.status(), 'disabled');
  assert.deepEqual(await cache.invalidate(A), { purged: false, redis: 'disabled', queued: false });
  assert.equal((await cache.inspect(A)).redis.status, 'disabled');
});

const redisServer = spawnSync('which', ['redis-server']).status === 0;
await check('REAL OUTAGE AND RECOVERY: kill the Redis server mid-flight; reads keep working, then it reconnects by itself and refills', async () => {
  if (!redisServer) { skipped += 1; console.log('    (redis-server binary not found: skipped)'); return; }
  const port = await new Promise((resolve) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const start = () => spawn('redis-server', ['--port', String(port), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  let proc = start();
  const m = createRedisManager({ url: `redis://127.0.0.1:${port}`, log: { info() {}, warn() {}, error() {} } });
  const cache = createSettingsCache({ redis: m, load: loadSettings, namespace: `slotwise:test:${tag}-real` });
  try {
    await until(() => m.status() === 'up', 'throwaway redis up');
    assert.equal((await cache.get(A)).source, 'database');
    assert.equal((await cache.get(A)).source, 'cache');

    proc.kill('SIGKILL');                                                              // the outage
    await until(() => m.status() === 'down', 'noticed the outage');
    const t = Date.now();
    const during = await cache.get(A);
    assert.equal(during.source, 'database-fallback'); assert.ok(Date.now() - t < 400);

    proc = start();                                                                    // Redis comes back (empty: it had no persistence)
    await until(() => m.status() === 'up', 'automatic reconnect', 12000);
    assert.equal((await cache.get(A)).source, 'database');                             // refilled from PostgreSQL
    assert.equal((await cache.get(A)).source, 'cache');
  } finally { m.close(); proc.kill('SIGKILL'); }
});

// ------------------------------------------------------------------ cleanup
await restoreSeed();
if (raw) { const keys = await raw.keys(`slotwise:test:${tag}*`); if (keys.length) await raw.del(...keys); raw.disconnect(); }
redis.close();
server.close();
await pool.end(); await adminPool.end();

const failed = results.filter((ok) => !ok).length;
const note = skipped ? ` (${skipped} skipped because Redis was not available: see README "Running Redis")` : '';
console.log(failed ? `\n${failed} check(s) FAILED${note}\n` : `\nAll ${results.length} cache checks passed ✅${note}\n`);
process.exit(failed ? 1 : 0);
