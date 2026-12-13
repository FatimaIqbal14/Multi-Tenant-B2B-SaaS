// End-to-end checks against the RUNNING API. Run: npm run test:api   (API must be up, DB seeded)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const BASE = process.env.API_URL ?? 'http://localhost:4000/api';
const PASSWORD = 'Password123!';
const results = [];

async function check(name, fn) {
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
}

async function login(slug, email) {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, email, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `login failed for ${email}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { cookie, user: (await res.json()).user };
}

async function call(session, method, path, { body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(session && { Cookie: session.cookie }), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

const owner = await login('brightside-dental', 'owner@brightside.test');
const member = await login('brightside-dental', 'frontdesk@brightside.test');
const other = await login('northwind-physio', 'owner@northwind.test');

const tag = crypto.randomBytes(3).toString('hex');
const payload = (over = {}) => ({
  title: `Test ${tag}`, clientName: 'Test Client', clientEmail: 'test@example.com',
  startsAt: '2027-03-01T10:00:00.000Z', endsAt: '2027-03-01T11:00:00.000Z', ...over,
});
const post = (session, key, body) => call(session, 'POST', '/bookings', { body, headers: key ? { 'Idempotency-Key': key } : {} });
const countByTitle = async (title) => (await call(owner, 'GET', `/bookings?q=${encodeURIComponent(title)}`)).json.meta.total;

console.log('\nBookings API checks\n');

await check('unauthenticated request gets the standard error shape', async () => {
  const r = await call(null, 'GET', '/bookings');
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'UNAUTHENTICATED');
  assert.ok(r.json.error.requestId && r.json.error.message);
});

await check('POST without Idempotency-Key is rejected (400 IDEMPOTENCY_KEY_REQUIRED)', async () => {
  const r = await post(owner, null, payload());
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
});

const key = crypto.randomUUID();
let created;
await check('POST with a key creates the booking (201)', async () => {
  const r = await post(owner, key, payload({ title: `Retry ${tag}` }));
  assert.equal(r.status, 201);
  assert.equal(r.json.status, 'confirmed');
  assert.equal(r.json.createdBy.id, owner.user.id);
  created = r.json;
});

await check('retrying with the SAME key replays the response and creates nothing new', async () => {
  const r = await post(owner, key, payload({ title: `Retry ${tag}` }));
  assert.equal(r.status, 201);
  assert.equal(r.json.id, created.id);
  assert.equal(r.headers.get('idempotent-replayed'), 'true');
  assert.equal(await countByTitle(`Retry ${tag}`), 1);
});

await check('same key + DIFFERENT body is rejected (422 IDEMPOTENCY_KEY_REUSED)', async () => {
  const r = await post(owner, key, payload({ title: `Different ${tag}` }));
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
});

await check('8 CONCURRENT requests with one key create exactly one booking', async () => {
  const k = crypto.randomUUID();
  const body = payload({ title: `Race ${tag}` });
  const rs = await Promise.all(Array.from({ length: 8 }, () => post(owner, k, body)));
  assert.ok(rs.every((r) => r.status === 201), rs.map((r) => r.status).join(','));
  assert.equal(new Set(rs.map((r) => r.json.id)).size, 1);
  assert.equal(await countByTitle(`Race ${tag}`), 1);
});

await check('a failed request does not burn its key (can retry after fixing)', async () => {
  const k = crypto.randomUUID();
  const bad = await post(owner, k, payload({ endsAt: '2027-03-01T09:00:00.000Z' }));
  assert.equal(bad.status, 422);
  const good = await post(owner, k, payload({ title: `Fixed ${tag}` }));
  assert.equal(good.status, 201);
});

await check('validation: end before start, bad email, unknown field, >24h', async () => {
  const k = () => crypto.randomUUID();
  const a = await post(owner, k(), payload({ endsAt: '2027-03-01T09:00:00.000Z' }));
  assert.equal(a.status, 422); assert.ok(a.json.error.fields.endsAt);
  const b = await post(owner, k(), payload({ clientEmail: 'nope' }));
  assert.ok(b.json.error.fields.clientEmail);
  const c = await post(owner, k(), { ...payload(), tenant_id: crypto.randomUUID() });
  assert.equal(c.json.error.fields.tenant_id, 'Unknown field');   // mass-assignment attempt blocked
  const d = await post(owner, k(), payload({ endsAt: '2027-03-03T10:00:00.000Z' }));
  assert.ok(d.json.error.fields.endsAt);
  assert.equal(a.json.error.code, 'VALIDATION_ERROR');
});

await check('GET by id works; another tenant gets 404 (isolation)', async () => {
  assert.equal((await call(owner, 'GET', `/bookings/${created.id}`)).status, 200);
  assert.equal((await call(other, 'GET', `/bookings/${created.id}`)).status, 404);
  assert.equal((await call(other, 'PATCH', `/bookings/${created.id}`, { body: { title: 'hijack' } })).status, 404);
  assert.equal((await call(other, 'DELETE', `/bookings/${created.id}`)).status, 404);
  assert.equal((await call(owner, 'GET', '/bookings/not-a-uuid')).status, 404);
});

await check('RBAC: a member cannot edit/delete someone else’s booking, but can edit their own', async () => {
  assert.equal((await call(member, 'PATCH', `/bookings/${created.id}`, { body: { title: 'x1' } })).status, 403);
  assert.equal((await call(member, 'DELETE', `/bookings/${created.id}`)).status, 403);
  const mine = await post(member, crypto.randomUUID(), payload({ title: `Mine ${tag}` }));
  assert.equal(mine.status, 201);
  assert.equal((await call(member, 'PATCH', `/bookings/${mine.json.id}`, { body: { status: 'pending' } })).status, 200);
});

await check('PATCH: partial update, same body twice = same result, rules enforced', async () => {
  const body = { title: `Renamed ${tag}`, status: 'cancelled' };
  const r1 = await call(owner, 'PATCH', `/bookings/${created.id}`, { body });
  const r2 = await call(owner, 'PATCH', `/bookings/${created.id}`, { body });
  assert.equal(r1.status, 200);
  assert.deepEqual({ ...r1.json, updatedAt: 0, version: 0 }, { ...r2.json, updatedAt: 0, version: 0 });   // version legitimately increments
  assert.equal((await call(owner, 'PATCH', `/bookings/${created.id}`, { body: {} })).status, 422);
  const early = await call(owner, 'PATCH', `/bookings/${created.id}`, { body: { endsAt: '2027-03-01T08:00:00.000Z' } });
  assert.equal(early.status, 422);                       // checked against the stored startsAt
});

await check('list: filters, search, pagination meta', async () => {
  const all = await call(owner, 'GET', '/bookings?limit=2&page=1');
  assert.equal(all.status, 200);
  assert.equal(all.json.data.length, 2);
  assert.ok(all.json.meta.total >= 5 && all.json.meta.totalPages >= 3);
  const cancelled = await call(owner, 'GET', '/bookings?status=cancelled');
  assert.ok(cancelled.json.data.every((b) => b.status === 'cancelled'));
  assert.equal((await call(owner, 'GET', '/bookings?limit=9999')).status, 422);
  assert.equal((await call(owner, 'GET', '/bookings?bogus=1')).status, 422);
});

await check('DELETE: 204, then 404; owner can delete', async () => {
  assert.equal((await call(owner, 'DELETE', `/bookings/${created.id}`)).status, 204);
  assert.equal((await call(owner, 'GET', `/bookings/${created.id}`)).status, 404);
  assert.equal((await call(owner, 'DELETE', `/bookings/${created.id}`)).status, 404);
});

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) FAILED\n` : `\nAll ${results.length} API checks passed ✅\n`);
process.exit(failed ? 1 : 0);
