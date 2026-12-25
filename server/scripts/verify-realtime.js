// Multi-user real-time checks. Starts the real API + WebSocket server in-process and connects real Yjs clients
// (several "users", several tabs). Run: npm run test:realtime   (database migrated + seeded)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';

const { app } = await import('../src/app.js');
const { env } = await import('../src/config/env.js');
const { attachRealtime } = await import('../src/realtime/server.js');
const { adminPool } = await import('../src/db/admin.js');
const { pool } = await import('../src/db/pool.js');

const server = app.listen(0);
const realtime = attachRealtime(server);
const PORT = server.address().port;
const API = `http://127.0.0.1:${PORT}/api`;
const WS = `ws://127.0.0.1:${PORT}/ws/notes`;
const ORIGIN = env.CLIENT_ORIGIN;

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
};
const until = async (cond, what, ms = 6000) => {
  const start = Date.now();
  for (;;) {
    let value; try { value = await cond(); } catch { value = false; }
    if (value) return value;
    if (Date.now() - start > ms) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ REST helpers
async function login(slug, email) {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, email, password: 'Password123!' }) });
  assert.equal(res.status, 200, `login ${email}`);
  return { cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), user: (await res.json()).user };
}
async function rest(session, method, path, body) {
  const res = await fetch(`${API}${path}`, { method,
    headers: { 'Content-Type': 'application/json', Cookie: session.cookie, ...(method === 'POST' && { 'Idempotency-Key': crypto.randomUUID() }) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const tag = crypto.randomBytes(3).toString('hex');
const created = [];
async function newBooking(session, notes = '') {
  const r = await rest(session, 'POST', '/bookings', { title: `RT ${tag}`, clientName: 'Realtime Test', notes,
    startsAt: '2027-04-01T10:00:00.000Z', endsAt: '2027-04-01T11:00:00.000Z' });
  assert.equal(r.status, 201); created.push(r.json.id);
  return r.json;
}

// ------------------------------------------------------------------ WebSocket client (what the browser does)
const clients = [];
function connect(session, bookingId, opts = {}) {
  class AuthedWS extends WebSocket {
    constructor(url, protocols) { super(url, protocols, { headers: { Cookie: session.cookie, Origin: ORIGIN } }); }
  }
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(WS, bookingId, doc, { WebSocketPolyfill: AuthedWS, disableBc: true, maxBackoffTime: 300, ...opts });
  provider.messageHandlers[5] = (_enc, dec, p) => p.emit('saved', [decoding.readVarUint8Array(dec)]);   // server's "saved" message
  const c = { doc, provider, text: doc.getText('notes'), awareness: provider.awareness, closeCodes: [], statuses: [] };
  provider.on('status', ({ status }) => c.statuses.push(status));
  provider.on('connection-close', (e) => c.closeCodes.push(e?.code));
  provider.on('closed', ({ code }) => c.closeCodes.push(`terminal:${code}`));
  clients.push(c);
  return c;
}
const synced = (c) => until(() => c.provider.synced, 'client synced');
const stop = (c) => { c.provider.destroy(); c.doc.destroy(); };
const clockOf = (doc) => Y.decodeStateVector(Y.encodeStateVector(doc)).get(doc.clientID) ?? 0;
const savedAfterEdit = (c) => new Promise((resolve) => {
  const h = (sv) => { if ((Y.decodeStateVector(sv).get(c.doc.clientID) ?? 0) >= clockOf(c.doc)) { c.provider.off('saved', h); resolve(); } };
  c.provider.on('saved', h);
});
const others = (c) => [...c.awareness.getStates()].filter(([id]) => id !== c.doc.clientID).map(([, s]) => s);

function probe(url, headers) {                    // raw handshake: what does the server answer?
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.on('unexpected-response', (_req, res) => { resolve({ status: res.statusCode }); ws.terminate(); });
    ws.on('close', (code) => resolve({ code }));
    ws.on('open', () => setTimeout(() => { resolve({ opened: true }); ws.terminate(); }, 400));   // still open after 400 ms = accepted
    ws.on('error', () => {});
  });
}

// ------------------------------------------------------------------ fixtures
const owner = await login('brightside-dental', 'owner@brightside.test');     // Maya Okafor
const member = await login('brightside-dental', 'frontdesk@brightside.test'); // Priya Nair
const stranger = await login('northwind-physio', 'owner@northwind.test');    // other organization

console.log('\nReal-time collaboration\n');

const b1 = await newBooking(owner, 'Initial notes');

await check('security: no session -> 401, foreign origin -> 403, other tenant’s booking -> closed with 4404', async () => {
  assert.deepEqual(await probe(`${WS}/${b1.id}`, { Origin: ORIGIN }), { status: 401 });
  assert.deepEqual(await probe(`${WS}/${b1.id}`, { Cookie: owner.cookie, Origin: 'https://evil.example' }), { status: 403 });
  assert.deepEqual(await probe(`${WS}/not-a-uuid`, { Cookie: owner.cookie, Origin: ORIGIN }), { status: 404 });
  assert.deepEqual(await probe(`${WS}/${b1.id}`, { Cookie: stranger.cookie, Origin: ORIGIN }), { code: 4404 });   // RLS: booking doesn't exist for them
  assert.deepEqual(await probe(`${WS}/${b1.id}`, { Cookie: 'slotwise_session=forged.token.here', Origin: ORIGIN }), { status: 401 });
});

await check('subdomain origins of the app are accepted (acme.localhost)', async () => {
  const sub = ORIGIN.replace('://', '://acme.');
  assert.deepEqual(await probe(`${WS}/${b1.id}`, { Cookie: owner.cookie, Origin: sub }), { opened: true });
});

let A; let B;
await check('two users join; seeded notes arrive exactly once (even when both join at the same instant)', async () => {
  A = connect(owner, b1.id); B = connect(member, b1.id);
  await Promise.all([synced(A), synced(B)]);
  assert.equal(A.text.toString(), 'Initial notes');
  assert.equal(B.text.toString(), 'Initial notes');
});

await check('typing in one client is broadcast to the other', async () => {
  A.text.insert(A.text.length, ' + from Maya');
  await until(() => B.text.toString() === 'Initial notes + from Maya', 'B sees A’s text');
  B.text.insert(0, 'Priya: ');
  await until(() => A.text.toString() === 'Priya: Initial notes + from Maya', 'A sees B’s text');
});

await check('CONCURRENT edits made at the same instant converge, with nothing lost', async () => {
  A.doc.transact(() => A.text.insert(0, '[A]'));
  B.doc.transact(() => B.text.insert(B.text.length, '[B]'));
  await until(() => A.text.toString() === B.text.toString(), 'convergence');
  const t = A.text.toString();
  assert.ok(t.startsWith('[A]') && t.endsWith('[B]') && t.includes('Initial notes'), t);
});

await check('presence: each user sees the other, with the identity PROVEN by the session (spoofing is overwritten)', async () => {
  A.awareness.setLocalStateField('user', { id: 'whoever', name: 'Maya (client says)' });
  B.awareness.setLocalStateField('user', { id: owner.user.id, name: 'Admin Impostor', color: '#000' });   // Priya pretends to be Maya
  await until(() => others(A).some((s) => s.user?.name === 'Priya Nair') && others(B).some((s) => s.user?.name === 'Maya Okafor'), 'presence');
  assert.ok(!others(A).some((s) => s.user?.name === 'Admin Impostor'), 'spoofed name leaked');
  assert.equal(others(A).find((s) => s.user.name === 'Priya Nair').user.id, member.user.id);
  assert.match(others(A)[0].user.color, /^#[0-9A-F]{6}$/i);
});

await check('typing indicator is broadcast, and clears; leaving removes the user from everyone’s presence', async () => {
  B.awareness.setLocalStateField('typing', true);
  await until(() => others(A).some((s) => s.user?.name === 'Priya Nair' && s.typing === true), 'typing on');
  B.awareness.setLocalStateField('typing', false);
  await until(() => others(A).some((s) => s.user?.name === 'Priya Nair' && s.typing === false), 'typing off');
  const bClientId = B.doc.clientID;
  stop(B);
  await until(() => !A.awareness.getStates().has(bClientId), 'B removed from presence');
});

await check('auto-save: the server confirms (via state vector) that MY latest edit is persisted; DB has text + CRDT state', async () => {
  const saved = savedAfterEdit(A);
  A.text.insert(A.text.length, ' [saved?]');
  await saved;
  const { rows: [row] } = await adminPool.query('SELECT notes FROM bookings WHERE id = $1', [b1.id]);
  assert.equal(row.notes, A.text.toString());
  const { rowCount } = await adminPool.query('SELECT 1 FROM booking_note_docs WHERE booking_id = $1', [b1.id]);
  assert.equal(rowCount, 1);
});

await check('everyone leaves -> the document is saved; a later visitor receives it from the database', async () => {
  const expected = A.text.toString();
  stop(A);
  await sleep(200);
  const C = connect(owner, b1.id);
  await synced(C);
  assert.equal(C.text.toString(), expected);
  stop(C);
});

await check('RECONNECT: edits made while offline merge with what others did meanwhile', async () => {
  const b2 = await newBooking(owner, '');
  const X = connect(owner, b2.id); const Y2 = connect(member, b2.id);
  await Promise.all([synced(X), synced(Y2)]);
  X.text.insert(0, 'base ');
  await until(() => Y2.text.toString() === 'base ', 'initial sync');

  X.provider.disconnect();                                              // X loses its connection
  await until(() => X.statuses.includes('disconnected'), 'X offline');
  X.text.insert(X.text.length, 'OFFLINE-X');                            // keeps typing locally
  Y2.text.insert(Y2.text.length, 'ONLINE-Y');                           // others keep going
  await sleep(150);
  assert.ok(!X.text.toString().includes('ONLINE-Y'), 'X must not see Y yet');

  X.provider.connect();                                                 // connection returns
  await until(() => X.text.toString() === Y2.text.toString() && X.text.toString().includes('OFFLINE-X') && X.text.toString().includes('ONLINE-Y'), 'merge after reconnect');
  assert.deepEqual(X.statuses.filter((s, i, a) => s !== a[i - 1]).slice(-3), ['disconnected', 'connecting', 'connected']);
  stop(X); stop(Y2);
});

await check('the client auto-reconnects after the SERVER drops it (no manual action)', async () => {
  const b3 = await newBooking(owner, 'resilient');
  const X = connect(owner, b3.id);
  await synced(X);
  [...realtime.wss.clients].forEach((ws) => ws.terminate());            // network cut, server side
  await until(() => X.statuses.at(-1) === 'disconnected', 'noticed the drop');
  await until(() => X.provider.synced, 'auto re-synced');
  X.text.insert(0, 'back: ');
  const C = connect(member, b3.id); await synced(C);
  await until(() => C.text.toString() === 'back: resilient', 'works again');
  stop(X); stop(C);
});

await check('size cap: 3,000 pasted characters are clamped to 2,000 for everybody', async () => {
  const b4 = await newBooking(owner, '');
  const X = connect(owner, b4.id); const Y2 = connect(member, b4.id);
  await Promise.all([synced(X), synced(Y2)]);
  X.text.insert(0, 'x'.repeat(3000));
  await until(() => X.text.length === 2000 && Y2.text.length === 2000, 'clamped to 2000');
  stop(X); stop(Y2);
});

await check('notes changed through the REST API appear live for connected users; version increments', async () => {
  const b5 = await newBooking(owner, 'old text');
  const X = connect(member, b5.id); await synced(X);
  const r = await rest(owner, 'PATCH', `/bookings/${b5.id}`, { notes: 'Replaced via API' });
  assert.equal(r.status, 200); assert.equal(r.json.version, b5.version + 1);
  await until(() => X.text.toString() === 'Replaced via API', 'live update from REST');
  stop(X);
});

await check('OPTIMISTIC CONCURRENCY: a stale expectedVersion gets 409 EDIT_CONFLICT instead of overwriting', async () => {
  const b6 = await newBooking(owner, '');
  const v = b6.version;
  const ok = await rest(owner, 'PATCH', `/bookings/${b6.id}`, { title: 'First save wins', expectedVersion: v });
  assert.equal(ok.status, 200); assert.equal(ok.json.version, v + 1);
  const stale = await rest(owner, 'PATCH', `/bookings/${b6.id}`, { title: 'Late save loses', expectedVersion: v });
  assert.equal(stale.status, 409); assert.equal(stale.json.error.code, 'EDIT_CONFLICT');
  assert.equal((await rest(owner, 'GET', `/bookings/${b6.id}`)).json.title, 'First save wins');
  assert.equal((await rest(owner, 'PATCH', `/bookings/${b6.id}`, { expectedVersion: v + 1 })).status, 422);   // nothing to change
  assert.equal((await rest(owner, 'PATCH', `/bookings/${b6.id}`, { title: 'No version = last write wins' })).status, 200);
});

await check('deleting a booking disconnects its editors with 4404 and they do NOT keep retrying', async () => {
  const b7 = await newBooking(owner, 'doomed');
  const X = connect(member, b7.id); await synced(X);
  assert.equal((await rest(owner, 'DELETE', `/bookings/${b7.id}`)).status, 204);
  await until(() => X.closeCodes.includes('terminal:4404'), 'terminal close 4404');
  const attempts = X.statuses.length;
  await sleep(800);
  assert.equal(X.statuses.length, attempts, 'must stop reconnecting');
  stop(X);
});

// The three REST-vs-live-document gaps from the mentor feedback.
const dbNotes = async (id) => (await adminPool.query('SELECT notes FROM bookings WHERE id = $1', [id])).rows[0].notes;

await check('REST vs live 1: a REST edit made while a room save is pending is NOT overwritten by that save', async () => {
  const b = await newBooking(owner, 'hello world');
  const X = connect(member, b.id); await synced(X);
  X.text.insert(X.text.length, ' TYPED');                                   // save is now debouncing in the room
  await sleep(100);
  const r = await rest(owner, 'PATCH', `/bookings/${b.id}`, { notes: 'HELLO world' });
  assert.equal(r.status, 200);
  await sleep(1500);                                                        // let the debounced save run
  assert.equal(await dbNotes(b.id), 'HELLO world TYPED');
  assert.equal(X.text.toString(), 'HELLO world TYPED');
  stop(X);
});

await check('REST vs live 2: a room that is loading while REST writes cannot bring the old text back', async () => {
  for (const roomFirst of [true, false]) {                                  // both orders of arrival at the lock
    const b = await newBooking(owner, 'old text');
    const blocker = await adminPool.connect();
    await blocker.query('BEGIN');
    await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [`notes:${b.id}`]);   // hold both back
    let X; let patch;
    const join = () => { X = connect(member, b.id); };
    const write = () => { patch = rest(owner, 'PATCH', `/bookings/${b.id}`, { notes: 'NEW TEXT' }); };
    const [first, second] = roomFirst ? [join, write] : [write, join];
    first(); await sleep(250); second(); await sleep(250);
    await blocker.query('COMMIT'); blocker.release();
    assert.equal((await patch).status, 200);
    await synced(X);
    await until(() => X.text.toString() === 'NEW TEXT', `live text (room ${roomFirst ? 'first' : 'second'})`);
    X.text.insert(0, '> ');                                                 // force the room to save once more
    await sleep(1200);
    assert.equal(await dbNotes(b.id), '> NEW TEXT');
    stop(X);
  }
});

await check('REST vs live 3: text typed by one person survives another person’s REST edit (merge, not replace-all)', async () => {
  const b = await newBooking(owner, 'Agenda: budget');
  const X = connect(member, b.id); await synced(X);
  X.text.insert(X.text.length, ', hiring');                                 // not saved yet when the PATCH lands
  assert.equal((await rest(owner, 'PATCH', `/bookings/${b.id}`, { notes: 'Meeting agenda: budget' })).status, 200);
  await until(() => X.text.toString() === 'Meeting agenda: budget, hiring', 'merged text');
  await sleep(1500);
  assert.equal(await dbNotes(b.id), 'Meeting agenda: budget, hiring');
  stop(X);
});

await check('presence: a client cannot take over another user’s presence entry', async () => {
  const b = await newBooking(owner, '');
  const X = connect(owner, b.id); const Y2 = connect(member, b.id);
  await Promise.all([synced(X), synced(Y2)]);
  X.awareness.setLocalStateField('typing', false);
  await until(() => others(Y2).some((s) => s.user?.name === 'Maya Okafor'), 'Maya visible');
  const encoding = await import('lib0/encoding');
  const forged = encoding.createEncoder();                                  // Priya sends a state for MAYA's client id
  encoding.writeVarUint(forged, 1); encoding.writeVarUint(forged, X.doc.clientID);
  encoding.writeVarUint(forged, 9999); encoding.writeVarString(forged, '{"typing":true}');
  const message = encoding.createEncoder();
  encoding.writeVarUint(message, 1); encoding.writeVarUint8Array(message, encoding.toUint8Array(forged));
  Y2.provider.ws.send(encoding.toUint8Array(message));
  const Z = connect(member, b.id); await synced(Z);
  await sleep(300);
  assert.ok(others(Z).some((s) => s.user?.name === 'Maya Okafor'), 'Maya’s presence was taken over by someone else');
  stop(X); stop(Y2); stop(Z);
});

// ------------------------------------------------------------------ cleanup
clients.forEach((c) => { try { stop(c); } catch { /* already stopped */ } });
await adminPool.query('DELETE FROM bookings WHERE id = ANY($1)', [created]);
await realtime.close();
server.close();
await pool.end(); await adminPool.end();

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) FAILED\n` : `\nAll ${results.length} real-time checks passed ✅\n`);
process.exit(failed ? 1 : 0);
