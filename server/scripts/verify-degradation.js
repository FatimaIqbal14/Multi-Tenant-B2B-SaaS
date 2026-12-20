// Graceful-degradation checks: the API must keep serving settings (from PostgreSQL) when Redis is missing,
// down, or dies mid-flight, and must come back cleanly. Run: npm run test:degradation
//
// It starts its OWN API instances (ports 4010/4011) pointed at a Redis that does not exist, so it needs no Docker
// control. If a `redis-server` binary is on PATH it also proves recovery and a live outage; otherwise those two
// checks are skipped with a note (see the README for the manual `docker compose stop redis` walkthrough).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'Password123!';
const REDIS_PORT = 6390;
const haveRedisBinary = spawnSync('redis-server', ['--version']).status === 0;
let failed = 0, skipped = 0;
const children = [];

async function check(name, fn) {
  try { await fn(); console.log(`  ✔ ${name}`); }
  catch (e) { failed++; console.log(`  ✘ ${name}\n      ${e.message}`); }
}
const skip = (name, why) => { skipped++; console.log(`  - ${name} (skipped: ${why})`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000, step = 250) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting'); await sleep(step); }
};

function startApi(port, redisUrl) {
  const child = spawn('node', ['src/index.js'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), REDIS_URL: redisUrl, SETTINGS_CACHE_TTL_SECONDS: '300' },
  });
  children.push(child);
  return { child, base: `http://localhost:${port}/api` };
}
function startRedis() {
  const child = spawn('redis-server', ['--port', String(REDIS_PORT), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  children.push(child);
  return child;
}
const stop = (child) => new Promise((r) => { child.once('exit', r); child.kill('SIGKILL'); });

async function session(base) {
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'atlas-coworking', email: 'owner@atlas.test', password: PASSWORD }),
  });
  assert.equal(res.status, 200, 'login');
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
const api = (base, cookie) => async (method, p, body) => {
  const t = Date.now();
  const res = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, ms: Date.now() - t, xcache: res.headers.get('x-cache'), redis: res.headers.get('x-cache-redis'), json: text ? JSON.parse(text) : null };
};
const health = async (base) => (await fetch(`${base}/health`)).json();

process.on('exit', () => children.forEach((c) => c.kill('SIGKILL')));
console.log('\nGraceful degradation checks\n');

// ===================================================== A) Redis configured but unreachable
console.log('A) REDIS_URL points at a Redis that is not running');
const A = startApi(4010, `redis://127.0.0.1:${REDIS_PORT}`);
await until(async () => (await fetch(`${A.base}/health`)).ok);
const cookie = await session(A.base);
const call = api(A.base, cookie);
let current;

await check('the API starts and /api/health stays 200 (cache: "down")', async () => {
  const res = await fetch(`${A.base}/health`);
  assert.equal(res.status, 200);
  const h = await res.json();
  assert.equal(h.status, 'ok');
  assert.equal(h.cache, 'down');
});

await check('GET /settings still works: served from PostgreSQL, flagged BYPASS, and fast (no hanging on Redis)', async () => {
  const r = await call('GET', '/settings');
  assert.equal(r.status, 200);
  assert.equal(r.xcache, 'BYPASS');
  assert.equal(r.redis, 'down');
  assert.equal(r.json.cache.status, 'BYPASS');
  assert.equal(r.json.settings.name, 'Atlas Coworking');
  assert.ok(r.ms < 1500, `took ${r.ms} ms`);
  current = r.json;
});

await check('PUT /settings still saves to PostgreSQL; the response says the cache could not be updated', async () => {
  const r = await call('PUT', '/settings', { expectedVersion: current.version, settings: { ...current.settings, bufferMinutes: 25 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.version, current.version + 1);
  assert.equal(r.json.cache.status, 'PENDING_INVALIDATION');
  current = r.json;
});

await check('reads after that save show the NEW value straight from the database (never a stale one)', async () => {
  const r = await call('GET', '/settings');
  assert.equal(r.json.settings.bufferMinutes, 25);
  assert.equal(r.json.version, current.version);
});

await check('cache admin endpoints degrade politely: status reports "down"; invalidate answers 200 with invalidated:false', async () => {
  const s = await call('GET', '/settings/cache/status');
  assert.equal(s.status, 200);
  assert.equal(s.json.redis.state, 'down');
  assert.equal(s.json.redis.latencyMs, null);
  assert.ok(s.json.redis.lastError);
  const i = await call('POST', '/settings/cache/invalidate');
  assert.equal(i.status, 200);
  assert.equal(i.json.invalidated, false);
  assert.equal(i.json.settings.bufferMinutes, 25);
});

await check('?fresh=1 (the UI\'s database fallback) works too', async () => {
  const r = await call('GET', '/settings?fresh=1');
  assert.equal(r.status, 200);
  assert.equal(r.json.settings.bufferMinutes, 25);
});

await check('optimistic locking still protects writes without a cache (409 on a stale version)', async () => {
  const r = await call('PUT', '/settings', { expectedVersion: current.version - 1, settings: current.settings });
  assert.equal(r.status, 409);
});

// ===================================================== B) recovery and live outage (needs a redis-server binary)
console.log('\nB) Redis comes back, then dies while the API is running');
if (!haveRedisBinary) {
  skip('API reconnects by itself when Redis starts', 'no redis-server binary on PATH');
  skip('a stale copy that survived the outage is never served', 'no redis-server binary on PATH');
  skip('killing Redis while the API runs degrades to the database without errors', 'no redis-server binary on PATH');
} else {
  let redis = startRedis();
  await check('the API reconnects by itself (no restart) once Redis is reachable', async () => {
    await until(async () => (await health(A.base)).cache === 'up', 20000);
  });
  await check('the first read after recovery is fresh (MISS), the next is a HIT, and the value is the newest one', async () => {
    const a = await call('GET', '/settings');
    assert.equal(a.xcache, 'MISS');
    assert.equal(a.json.settings.bufferMinutes, 25);
    const b = await call('GET', '/settings');
    assert.equal(b.xcache, 'HIT');
    assert.equal(b.json.version, a.json.version);
  });
  await check('saves write through again after recovery', async () => {
    const cur = (await call('GET', '/settings')).json;
    const w = await call('PUT', '/settings', { expectedVersion: cur.version, settings: { ...cur.settings, bufferMinutes: 30 } });
    assert.equal(w.json.cache.status, 'UPDATED');
    const r = await call('GET', '/settings');
    assert.equal(r.xcache, 'HIT');
    assert.equal(r.json.settings.bufferMinutes, 30);
    current = r.json;
  });
  await check('Redis is killed while the API is running: the next read falls back to PostgreSQL, no error, no hang', async () => {
    await stop(redis);
    const r = await call('GET', '/settings');
    assert.equal(r.status, 200);
    assert.equal(r.xcache, 'BYPASS');
    assert.equal(r.json.settings.bufferMinutes, 30);
    assert.ok(r.ms < 1500, `took ${r.ms} ms`);
  });
  await check('a save made during that outage is not lost, and the OLD cached copy cannot come back', async () => {
    const w = await call('PUT', '/settings', { expectedVersion: current.version, settings: { ...current.settings, bufferMinutes: 35 } });
    assert.equal(w.status, 200);
    assert.equal(w.json.cache.status, 'PENDING_INVALIDATION');
    redis = startRedis();                                    // a brand-new empty Redis: even so, nothing stale may appear
    await until(async () => (await health(A.base)).cache === 'up', 20000);
    const r = await call('GET', '/settings');
    assert.equal(r.json.settings.bufferMinutes, 35);
    assert.equal(r.json.version, w.json.version);
  });
  await stop(redis);
}

// ===================================================== C) caching switched off
console.log('\nC) REDIS_URL is blank (caching disabled on purpose)');
const C = startApi(4011, '');
await until(async () => (await fetch(`${C.base}/health`)).ok);
const callC = api(C.base, await session(C.base));
await check('the app runs exactly the same without any cache: health says "disabled", reads are BYPASS from the database', async () => {
  assert.equal((await health(C.base)).cache, 'disabled');
  const r = await callC('GET', '/settings');
  assert.equal(r.status, 200);
  assert.equal(r.xcache, 'BYPASS');
  assert.equal(r.redis, 'disabled');
  const w = await callC('PUT', '/settings', { expectedVersion: r.json.version, settings: r.json.settings });
  assert.equal(w.status, 200);
});

// ------------------------------------------------------------------ clean up
{
  const cur = (await callC('GET', '/settings')).json;
  await callC('PUT', '/settings', { expectedVersion: cur.version, settings: { ...cur.settings, bufferMinutes: 0 } });
}
children.forEach((c) => c.kill('SIGKILL'));
console.log(failed ? `\n${failed} check(s) failed\n` : `\nAll degradation checks passed${skipped ? ` (${skipped} skipped)` : ''}\n`);
process.exit(failed ? 1 : 0);
