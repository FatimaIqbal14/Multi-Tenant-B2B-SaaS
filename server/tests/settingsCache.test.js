// Unit tests for the settings cache: coherency, invalidation and graceful degradation.
// No Redis or PostgreSQL needed: Redis is replaced by an in-memory fake that behaves like the commands we use,
// and can be "turned off" mid-test. (The real Lua script + real Redis are covered by scripts/verify-cache.js.)
// Run: npm run test:cache-unit
import { test } from 'node:test';
import assert from 'node:assert/strict';

// env.js validates the environment on import; give it harmless values if the repo-root .env isn't there (CI).
process.env.DATABASE_URL ??= 'postgresql://x:x@localhost:5432/x';
process.env.DATABASE_ADMIN_URL ??= 'postgresql://x:x@localhost:5432/x';
process.env.APP_DB_PASSWORD ??= 'unit-test-password';
process.env.JWT_SECRET ??= 'unit-test-secret-unit-test-secret-unit-test-secret';
process.env.REDIS_URL = '';                 // blank = "no Redis" (dotenv won't overwrite an existing variable, so .env can't switch it back on)

const { createSettingsCache, settingsKey, SET_IF_NEWER } = await import('../src/lib/settingsCache.js');
const { settingsSchema, rowToEntry, DEFAULT_SETTINGS } = await import('../src/lib/settingsSchemas.js');

/** In-memory stand-in for the ioredis commands the cache uses, including a JS copy of the SET_IF_NEWER guard. */
function fakeRedis(clock) {
  const data = new Map();                                    // key -> { value, expiresAt }
  const live = (k) => { const e = data.get(k); if (e && e.expiresAt <= clock.t) data.delete(k); return data.get(k); };
  const redis = {
    data, down: false, failNext: 0, calls: [],
    client: {
      get: async (k) => live(k)?.value ?? null,
      del: async (k) => (data.delete(k) ? 1 : 0),
      eval: async (script, _n, key, payload, version, ttl) => {
        assert.equal(script, SET_IF_NEWER);
        const cur = live(key);
        if (cur) { try { if (JSON.parse(cur.value).version > Number(version)) return 0; } catch { /* overwrite junk */ } }
        data.set(key, { value: payload, expiresAt: clock.t + Number(ttl) * 1000 });
        return 1;
      },
    },
  };
  redis.run = async (op) => {
    redis.calls.push('op');
    if (redis.down) return { ok: false, error: new Error('Redis is down') };
    if (redis.failNext > 0) { redis.failNext--; return { ok: false, error: new Error('timeout') }; }
    return { ok: true, value: await op(redis.client) };
  };
  redis.state = (disabled) => (disabled ? 'disabled' : redis.down ? 'down' : 'up');
  return redis;
}

function setup({ ttl = 300, disabled = false } = {}) {
  const clock = { t: 1_700_000_000_000 };
  const redis = fakeRedis(clock);
  const db = { A: { version: 1, updatedAt: 't1', settings: { name: 'Acme', timezone: 'UTC' } },
               B: { version: 1, updatedAt: 't1', settings: { name: 'Bravo', timezone: 'UTC' } } };
  const loads = { A: 0, B: 0 };
  const loader = (id) => async () => { loads[id]++; return structuredClone(db[id]); };
  const cache = createSettingsCache({
    run: redis.run, state: () => redis.state(disabled), ttlSeconds: ttl, random: () => 0.5, now: () => clock.t,
  });
  return { clock, redis, db, loads, loader, cache };
}

// ---------------------------------------------------------------- coherency

test('first read is a MISS that fills the cache; the second read is a HIT and does not touch the database', async () => {
  const { cache, loader, loads } = setup();
  const a = await cache.get('A', loader('A'));
  assert.equal(a.cache.status, 'MISS');
  const b = await cache.get('A', loader('A'));
  assert.equal(b.cache.status, 'HIT');
  assert.equal(loads.A, 1, 'database was read exactly once');
  assert.deepEqual(b.settings, a.settings);
  assert.equal(b.cache.ttlSeconds, 300);
});

test('write-through: after a save the very next read returns the NEW value from cache (no stale window)', async () => {
  const { cache, loader, loads, db } = setup();
  await cache.get('A', loader('A'));
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } };
  const stored = await cache.store('A', structuredClone(db.A));
  assert.equal(stored.status, 'UPDATED');
  const r = await cache.get('A', loader('A'));
  assert.equal(r.cache.status, 'HIT');
  assert.equal(r.version, 2);
  assert.equal(r.settings.name, 'Acme 2');
  assert.equal(loads.A, 1);
});

test('version guard: a slow reader holding v1 cannot overwrite the v2 that a save just cached', async () => {
  const { cache, redis, loader, db } = setup();
  let release, started;
  const gate = new Promise((r) => { release = r; });
  const loaderStarted = new Promise((r) => { started = r; });
  const slowLoader = async () => { const snapshot = structuredClone(db.A); started(); await gate; return snapshot; };   // reads v1, then stalls

  const slowRead = cache.get('A', slowLoader);
  await loaderStarted;                                    // the reader now holds a v1 snapshot
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } };
  await cache.store('A', structuredClone(db.A));          // admin saves v2 while the reader is stalled
  release();
  const late = await slowRead;                            // the reader finishes and tries to populate v1
  assert.equal(late.version, 1, 'the reader still answers with what it read');
  assert.equal(JSON.parse(redis.data.get(settingsKey('A')).value).version, 2, 'but the cache keeps v2');
  assert.equal(cache.snapshot().staleRejected, 1);
  assert.equal((await cache.get('A', loader('A'))).version, 2);
});

test('TTL: an entry expires after its TTL and the next read reloads from the database', async () => {
  const { cache, clock, loader, loads } = setup({ ttl: 60 });
  await cache.get('A', loader('A'));
  clock.t += 59_000;
  assert.equal((await cache.get('A', loader('A'))).cache.status, 'HIT');
  clock.t += 2_000;
  assert.equal((await cache.get('A', loader('A'))).cache.status, 'MISS');
  assert.equal(loads.A, 2);
});

test('TTL jitter stays within +-10% of the configured value', async () => {
  for (const r of [0, 0.5, 0.999]) {
    const s = setup({ ttl: 1000 });
    const c = createSettingsCache({ run: s.redis.run, state: () => 'up', ttlSeconds: 1000, random: () => r, now: () => s.clock.t });
    const out = await c.get('A', s.loader('A'));
    assert.ok(out.cache.ttlSeconds >= 900 && out.cache.ttlSeconds <= 1100, `ttl ${out.cache.ttlSeconds}`);
  }
});

test('tenants never share a key: a save for A leaves B untouched', async () => {
  const { cache, loader, loads, db } = setup();
  assert.notEqual(settingsKey('A'), settingsKey('B'));
  await cache.get('A', loader('A'));
  await cache.get('B', loader('B'));
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } };
  await cache.store('A', structuredClone(db.A));
  const b = await cache.get('B', loader('B'));
  assert.equal(b.cache.status, 'HIT');
  assert.equal(b.settings.name, 'Bravo');
  assert.equal(loads.B, 1);
});

test('invalidate removes the entry; the next read is a MISS that reloads from the database', async () => {
  const { cache, loader, loads, db } = setup();
  await cache.get('A', loader('A'));
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Changed behind the cache', timezone: 'UTC' } };   // out-of-band change
  assert.equal((await cache.get('A', loader('A'))).settings.name, 'Acme', 'stale until invalidated (that is what TTL/invalidation are for)');
  assert.equal((await cache.invalidate('A')).invalidated, true);
  const r = await cache.get('A', loader('A'));
  assert.equal(r.cache.status, 'MISS');
  assert.equal(r.settings.name, 'Changed behind the cache');
  assert.equal(loads.A, 2);
});

test('fresh read skips the cached copy but repopulates it (REFRESH)', async () => {
  const { cache, loader, loads, db } = setup();
  await cache.get('A', loader('A'));
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } };
  const r = await cache.get('A', loader('A'), { fresh: true });
  assert.equal(r.cache.status, 'REFRESH');
  assert.equal(r.settings.name, 'Acme 2');
  assert.equal(loads.A, 2);
  assert.equal((await cache.get('A', loader('A'))).cache.status, 'HIT');
});

test('a corrupt cached value is discarded and rebuilt, not served and not fatal', async () => {
  const { cache, redis, loader } = setup();
  redis.data.set(settingsKey('A'), { value: '{not json', expiresAt: Infinity });
  const r = await cache.get('A', loader('A'));
  assert.equal(r.cache.status, 'MISS');
  assert.equal(r.settings.name, 'Acme');
  assert.equal(cache.snapshot().corrupt, 1);
  assert.equal((await cache.get('A', loader('A'))).cache.status, 'HIT');
});

// ------------------------------------------------------ graceful degradation

test('Redis down: reads fall back to the database (BYPASS) and never throw', async () => {
  const { cache, redis, loader, loads } = setup();
  redis.down = true;
  const r = await cache.get('A', loader('A'));
  assert.equal(r.cache.status, 'BYPASS');
  assert.equal(r.cache.redis, 'down');
  assert.equal(r.settings.name, 'Acme');
  assert.equal(loads.A, 1);
  await cache.get('A', loader('A'));
  assert.equal(loads.A, 2, 'every read goes to the database while Redis is down');
});

test('Redis errors mid-request (timeout): that read falls back to the database', async () => {
  const { cache, redis, loader } = setup();
  await cache.get('A', loader('A'));
  redis.failNext = 1;                                     // the GET times out, though Redis still reports "up"
  const r = await cache.get('A', loader('A'));
  assert.equal(r.cache.status, 'BYPASS');
  assert.equal(r.settings.name, 'Acme');
  assert.equal(cache.snapshot().errors >= 1, true);
});

test('Redis down during a save: the save still succeeds and a pending invalidation is recorded', async () => {
  const { cache, redis, db } = setup();
  redis.down = true;
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } };
  const out = await cache.store('A', structuredClone(db.A));
  assert.equal(out.status, 'PENDING_INVALIDATION');
  assert.equal(cache.snapshot().pendingInvalidations, 1);
});

test('recovery is coherent: an OLD copy that survived the outage is deleted before it can be served', async () => {
  const { cache, redis, loader, loads, db } = setup();
  await cache.get('A', loader('A'));                      // v1 cached
  redis.down = true;                                      // network partition: Redis keeps its data but is unreachable
  db.A = { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } };
  await cache.store('A', structuredClone(db.A));          // write-through missed -> pending
  redis.down = false;                                     // Redis comes back still holding v1
  assert.equal(JSON.parse(redis.data.get(settingsKey('A')).value).version, 1, 'precondition: stale v1 is still in Redis');
  const r = await cache.get('A', loader('A'));
  assert.equal(r.settings.name, 'Acme 2', 'the stale v1 was NOT served');
  assert.equal(r.version, 2);
  assert.equal(r.cache.status, 'MISS');
  assert.equal(cache.snapshot().pendingInvalidations, 0);
  assert.equal(loads.A, 2);
  assert.equal((await cache.get('A', loader('A'))).cache.status, 'HIT');
});

test('while an invalidation is still outstanding and Redis keeps failing, the cached copy is not trusted', async () => {
  const { cache, redis, loader } = setup();
  await cache.get('A', loader('A'));
  redis.failNext = 2;                                     // store's populate and its follow-up check both fail
  await cache.store('A', { version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } });
  assert.equal(cache.snapshot().pendingInvalidations, 1);
  redis.failNext = 1;                                     // clearing the pending key fails too
  const r = await cache.get('A', async () => ({ version: 2, updatedAt: 't2', settings: { name: 'Acme 2', timezone: 'UTC' } }));
  assert.equal(r.cache.status, 'BYPASS');
  assert.equal(r.settings.name, 'Acme 2');
});

test('invalidate while Redis is down is remembered and applied after recovery', async () => {
  const { cache, redis, loader } = setup();
  await cache.get('A', loader('A'));
  redis.down = true;
  assert.equal((await cache.invalidate('A')).invalidated, false);
  assert.equal(cache.snapshot().pendingInvalidations, 1);
  redis.down = false;
  assert.equal((await cache.get('A', loader('A'))).cache.status, 'MISS');
  assert.equal(cache.snapshot().pendingInvalidations, 0);
});

test('caching disabled (no REDIS_URL): everything works from the database and nothing is queued', async () => {
  const { cache, loader, loads, redis } = setup({ disabled: true });
  redis.down = true;                                      // run() fails exactly like a missing client would
  const r = await cache.get('A', loader('A'));
  assert.equal(r.cache.status, 'BYPASS');
  assert.equal(r.cache.redis, 'disabled');
  assert.equal((await cache.store('A', structuredClone(r))).status, 'BYPASS');
  assert.equal(cache.snapshot().pendingInvalidations, 0);
  assert.equal(loads.A, 1);
});

test('hit rate counts hits against all reads', async () => {
  const { cache, loader } = setup();
  await cache.get('A', loader('A'));                      // miss
  await cache.get('A', loader('A'));                      // hit
  await cache.get('A', loader('A'));                      // hit
  await cache.get('A', loader('A'));                      // hit
  assert.equal(cache.snapshot().hitRate, 75);
});

// --------------------------------------------------------------- the schema

test('rowToEntry fills defaults for an organization that never saved settings', () => {
  const e = rowToEntry({ name: 'Acme', timezone: 'Asia/Karachi', settings: {}, settings_version: 1, updated_at: new Date('2026-12-01T00:00:00Z') });
  assert.equal(e.version, 1);
  assert.equal(e.settings.name, 'Acme');
  assert.deepEqual(e.settings.businessHours, DEFAULT_SETTINGS.businessHours);
  assert.notEqual(e.settings.businessHours, DEFAULT_SETTINGS.businessHours, 'defaults are copied, never shared');
  assert.equal(e.updatedAt, '2026-12-01T00:00:00.000Z');
});

test('settings validation rejects bad input with a per-field message', () => {
  const ok = { name: 'Acme', timezone: 'Europe/London', businessHours: { start: '09:00', end: '17:00' }, workingDays: [5, 1, 3],
    defaultDurationMinutes: 30, bufferMinutes: 5, minNoticeHours: 2, maxAdvanceDays: 60, allowClientCancellation: true, reminderHoursBefore: 24, brandColor: '#0e3b43' };
  const good = settingsSchema.parse(ok);
  assert.deepEqual(good.workingDays, [1, 3, 5], 'days are sorted');
  assert.equal(good.brandColor, '#0E3B43');

  const bad = (over) => settingsSchema.safeParse({ ...ok, ...over });
  assert.equal(bad({ businessHours: { start: '18:00', end: '09:00' } }).success, false);
  assert.equal(bad({ timezone: 'Mars/Olympus' }).success, false);
  assert.equal(bad({ workingDays: [] }).success, false);
  assert.equal(bad({ workingDays: [1, 1] }).success, false);
  assert.equal(bad({ defaultDurationMinutes: 2 }).success, false);
  assert.equal(bad({ brandColor: 'red' }).success, false);
  assert.equal(bad({ surprise: 1 }).success, false, 'unknown fields are rejected');
});
