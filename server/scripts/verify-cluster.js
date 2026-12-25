// Production behaviour that needs MORE THAN ONE process: two real API instances sharing one PostgreSQL and one Redis.
// Live notes across instances, shared rate limits, health/readiness, structured logs, and a real Redis outage.
// Run: npm run test:cluster   (database migrated + seeded; `redis-server` on the PATH: the test starts its own)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';

const here = path.dirname(fileURLToPath(import.meta.url));
const { env } = await import('../src/config/env.js');
const { adminPool } = await import('../src/db/admin.js');

if (spawnSync('redis-server', ['--version']).status !== 0) {
  console.log('\n○ SKIPPED: `redis-server` is not on the PATH, so the multi-instance checks cannot run.\n');
  process.exit(0);
}

const REDIS_PORT = 6391;
const PORTS = [4101, 4102];
const ORIGIN = env.CLIENT_ORIGIN;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 10000) => {
  const start = Date.now();
  for (;;) {
    let v; try { v = await cond(); } catch { v = false; }
    if (v) return v;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for: ${what}`);
    await sleep(25);
  }
};
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
};

// ------------------------------------------------------------------ processes
let redisProcess;
const startRedis = async () => {
  redisProcess = spawn('redis-server', ['--port', String(REDIS_PORT), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  await sleep(400);
};
const stopRedis = () => new Promise((resolve) => { redisProcess.once('exit', resolve); redisProcess.kill('SIGKILL'); });

const instances = [];
function startApi(port, extra = {}) {
  const logs = [];
  const child = spawn(process.execPath, [path.join(here, '../src/index.js')], {
    env: { ...process.env, PORT: String(port), INSTANCE_ID: `api-${port}`, REDIS_URL: `redis://127.0.0.1:${REDIS_PORT}`,
      AUTH_RATE_LIMIT: '8', LOG_LEVEL: 'info', ...extra },
  });
  let buffered = '';
  const collect = (chunk) => {
    buffered += chunk;
    const lines = buffered.split('\n'); buffered = lines.pop();
    logs.push(...lines.filter(Boolean));
  };
  child.stdout.on('data', collect); child.stderr.on('data', collect);
  const instance = { port, child, logs, api: `http://127.0.0.1:${port}/api`, ws: `ws://127.0.0.1:${port}/ws/notes` };
  instances.push(instance);
  return instance;
}
const getJson = async (url) => { const r = await fetch(url); return { status: r.status, json: await r.json() }; };

async function login(instance, slug, email) {
  const res = await fetch(`${instance.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, email, password: 'Password123!' }) });
  return { status: res.status, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
}
async function rest(instance, session, method, url, body) {
  const res = await fetch(`${instance.api}${url}`, { method,
    headers: { 'Content-Type': 'application/json', Cookie: session.cookie, ...(method === 'POST' && { 'Idempotency-Key': crypto.randomUUID() }) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const clients = [];
function connect(instance, session, bookingId) {
  class AuthedWS extends WebSocket {
    constructor(url, protocols) { super(url, protocols, { headers: { Cookie: session.cookie, Origin: ORIGIN } }); }
  }
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(instance.ws, bookingId, doc, { WebSocketPolyfill: AuthedWS, disableBc: true, maxBackoffTime: 300 });
  provider.messageHandlers[5] = () => {};
  const c = { doc, provider, text: doc.getText('notes'), closeCodes: [] };
  provider.on('closed', ({ code }) => c.closeCodes.push(code));
  clients.push(c);
  return c;
}
const stop = (c) => { c.provider.destroy(); c.doc.destroy(); };
const synced = (c) => until(() => c.provider.synced, 'client synced');
const names = (c) => [...c.provider.awareness.getStates()].filter(([id]) => id !== c.doc.clientID).map(([, s]) => s.user?.name);
const same = (a, b, expectedParts) => until(() => a.text.toString() === b.text.toString() && expectedParts.every((p) => a.text.toString().includes(p)), `both show ${expectedParts.join(' + ')}`);
const dbNotes = async (id) => (await adminPool.query('SELECT notes FROM bookings WHERE id = $1', [id])).rows[0].notes;

const created = [];
console.log('\nTwo API instances, one Redis, one database\n');
try {
  await startRedis();
  const [one, two] = PORTS.map((p) => startApi(p));
  await until(async () => (await getJson(`${one.api}/ready`)).status === 200 && (await getJson(`${two.api}/ready`)).status === 200, 'both instances ready');

  const owner = await login(one, 'brightside-dental', 'owner@brightside.test');
  const member = await login(two, 'brightside-dental', 'frontdesk@brightside.test');
  const newBooking = async (notes) => {
    const r = await rest(one, owner, 'POST', '/bookings', { title: 'Cluster test', clientName: 'Cluster', notes,
      startsAt: '2027-04-02T10:00:00.000Z', endsAt: '2027-04-02T11:00:00.000Z' });
    assert.equal(r.status, 201, JSON.stringify(r.json)); created.push(r.json.id);
    return r.json;
  };

  const booking = await newBooking('Shared notes.');
  let A; let B;
  await check('people on DIFFERENT instances see each other’s presence and typing', async () => {
    A = connect(one, owner, booking.id); B = connect(two, member, booking.id);
    await Promise.all([synced(A), synced(B)]);
    A.provider.awareness.setLocalStateField('typing', false);
    B.provider.awareness.setLocalStateField('typing', false);
    await until(() => names(A).includes('Priya Nair') && names(B).includes('Maya Okafor'), 'presence across instances');
    A.text.insert(0, '[one] ');
    B.text.insert(B.text.length, ' [two]');
    await same(A, B, ['[one]', 'Shared notes.', '[two]']);
  });

  await check('leaving on one instance removes the person on the other', async () => {
    const C = connect(two, member, booking.id); await synced(C);
    C.provider.awareness.setLocalStateField('typing', false);
    const id = C.doc.clientID;
    await until(() => A.provider.awareness.getStates().has(id), 'C visible');
    stop(C);
    await until(() => !A.provider.awareness.getStates().has(id), 'C gone');
  });

  await check('a REST edit handled by instance 2 reaches an editor on instance 1', async () => {
    const b = await newBooking('before');
    const X = connect(one, owner, b.id); await synced(X);
    assert.equal((await rest(two, member, 'PATCH', `/bookings/${b.id}`, { title: 'Renamed' })).status, 403);   // still enforced
    assert.equal((await rest(two, owner, 'PATCH', `/bookings/${b.id}`, { notes: 'after' })).status, 200);
    await until(() => X.text.toString() === 'after', 'edit arrived');
    stop(X);
  });

  await check('deleting a booking on instance 2 disconnects editors on instance 1', async () => {
    const b = await newBooking('doomed');
    const X = connect(one, owner, b.id); await synced(X);
    assert.equal((await rest(two, owner, 'DELETE', `/bookings/${b.id}`)).status, 204);
    await until(() => X.closeCodes.includes(4404), 'closed 4404');
    stop(X);
  });

  await check('rate limit is SHARED: attempts on both instances count against one limit', async () => {
    const codes = [];
    for (let i = 0; i < 8; i += 1) codes.push((await login(i % 2 ? one : two, 'brightside-dental', 'owner@brightside.test')).status);
    assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429, 429], 'limit 8, two already used by the fixtures');
  });

  await check('REDIS OUTAGE: both instances stay ready and keep accepting edits; nothing is lost in the database', async () => {
    await stopRedis();
    await sleep(300);
    for (const i of [one, two]) {
      const r = await getJson(`${i.api}/ready`);
      assert.equal(r.status, 200); assert.equal(r.json.checks.redis, 'down');
    }
    assert.notEqual((await login(one, 'brightside-dental', 'owner@brightside.test')).status, 500);   // limiter falls back, never errors
    A.text.insert(0, '{offline-one} ');
    B.text.insert(B.text.length, ' {offline-two}');
    await until(async () => { const n = await dbNotes(booking.id); return n.includes('{offline-one}') && n.includes('{offline-two}'); }, 'both edits in PostgreSQL');
  });

  await check('after Redis returns, the two instances converge again', async () => {
    await startRedis();
    await same(A, B, ['{offline-one}', '{offline-two}', '[one]', '[two]']);
    A.text.insert(0, '!');
    await until(() => B.text.toString().startsWith('!'), 'live again');
  });

  await check('liveness vs readiness: with PostgreSQL unreachable the process is alive but NOT ready', async () => {
    const broken = startApi(4103, { DATABASE_URL: 'postgresql://app_user:nope@127.0.0.1:1/slotwise' });
    await until(async () => (await getJson(`${broken.api}/health`)).status === 200, 'alive');
    const r = await getJson(`${broken.api}/ready`);
    assert.equal(r.status, 503); assert.equal(r.json.checks.database, 'unreachable');
  });

  await check('logs are JSON lines with a request id, and contain no password or session cookie', async () => {
    const lines = one.logs.map((l) => JSON.parse(l));
    const request = lines.find((l) => l.msg === 'request' && l.path === '/api/auth/login');
    assert.ok(request?.requestId && request.status && typeof request.durationMs === 'number', JSON.stringify(request));
    const all = one.logs.join('\n');
    assert.ok(!all.includes('Password123!'), 'password in logs');
    assert.ok(!all.includes(owner.cookie.split('=')[1]), 'session token in logs');
  });

  await check('SIGTERM saves unsaved notes before the process exits', async () => {
    A.text.insert(0, 'LAST-WORDS ');
    await sleep(100);                                      // well inside the 800 ms debounce
    const exited = new Promise((r) => one.child.once('exit', r));
    one.child.kill('SIGTERM');
    assert.equal(await exited, 0);
    assert.ok((await dbNotes(booking.id)).includes('LAST-WORDS'));
  });
} finally {
  clients.forEach((c) => { try { stop(c); } catch { /* already stopped */ } });
  instances.forEach((i) => i.child.kill('SIGKILL'));
  redisProcess?.kill('SIGKILL');
  await adminPool.query('DELETE FROM bookings WHERE id = ANY($1)', [created]);
  await adminPool.end();
}

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) FAILED\n` : `\nAll ${results.length} cluster checks passed ✅\n`);
process.exit(failed ? 1 : 0);
