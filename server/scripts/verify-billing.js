// Billing checks. Runs the API in-process with a FAKE Stripe client, but uses Stripe's REAL
// webhook signature code, so signature verification is genuinely exercised.
// Run: npm run test:billing   (database migrated + seeded)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.STRIPE_WEBHOOK_SECRET = 'whsec_unit_test_secret_123';          // before the app reads its env
const { app } = await import('../src/app.js');
const { setStripeClient, Stripe } = await import('../src/billing/stripeClient.js');
const { adminPool } = await import('../src/db/admin.js');
const { pool } = await import('../src/db/pool.js');

const server = app.listen(0);
const BASE = `http://127.0.0.1:${server.address().port}/api`;
const tag = crypto.randomBytes(3).toString('hex');
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
};

// ----------------------------------------------------------------- fake Stripe
const calls = [];
const db = { subs: {}, invoices: {}, failNext: null };
const clone = (o) => structuredClone(o);
const now = () => Math.floor(Date.now() / 1000);

function makeSub({ id, customer, plan = 'pro', interval = 'month', status = 'active', cancel = false }) {
  const key = `slotwise_${plan}_${interval}`;
  return {
    id, object: 'subscription', customer, status, cancel_at_period_end: cancel, created: now(),
    current_period_end: now() + 30 * 86400,
    items: { data: [{ id: `si_${id}`, price: { id: `price_${key}`, lookup_key: key, recurring: { interval } } }] },
  };
}
const makeInvoice = (o) => ({
  object: 'invoice', status: 'paid', currency: 'usd', total: 2900, amount_due: 0, amount_paid: 2900,
  number: `TEST-${o.id}`, billing_reason: 'subscription_create', created: now(), period_start: now(), period_end: now() + 30 * 86400,
  hosted_invoice_url: `https://invoice.stripe.test/${o.id}`, invoice_pdf: `https://pay.stripe.test/${o.id}.pdf`,
  lines: { data: [{ description: '1 × Slotwise Pro (at $29.00 / month)' }] }, ...o,
});

const fake = {
  customers: { create: async (p, o) => { calls.push(['customers.create', p, o]); return { id: `cus_test_new_${tag}` }; } },
  prices: { list: async ({ lookup_keys }) => ({ data: [{ id: `price_${lookup_keys[0]}`, lookup_key: lookup_keys[0] }] }) },
  checkout: { sessions: { create: async (p, o) => { calls.push(['checkout', p, o]); return { id: 'cs_test_1', url: 'https://checkout.stripe.test/pay/cs_test_1' }; } } },
  billingPortal: { sessions: { create: async (p) => { calls.push(['portal', p]); return { url: 'https://billing.stripe.test/session' }; } } },
  subscriptions: {
    retrieve: async (id) => clone(db.subs[id]),
    list: async ({ customer }) => ({ data: Object.values(db.subs).filter((s) => s.customer === customer).map(clone) }),
    update: async (id, params, opts) => {
      calls.push(['subscriptions.update', id, params, opts]);
      const s = db.subs[id];
      if ('cancel_at_period_end' in params) s.cancel_at_period_end = params.cancel_at_period_end;
      if (params.items) {
        const key = params.items[0].price.replace('price_', '');
        s.items.data[0].price = { id: params.items[0].price, lookup_key: key, recurring: { interval: key.endsWith('year') ? 'year' : 'month' } };
      }
      return clone(s);
    },
  },
  invoices: {
    retrieve: async (id) => {
      if (db.failNext) { const e = db.failNext; db.failNext = null; throw e; }
      return clone(db.invoices[id]);
    },
    list: async ({ customer }) => ({ data: Object.values(db.invoices).filter((i) => i.customer === customer).map(clone) }),
  },
};
setStripeClient(fake);

// ------------------------------------------------------------------ helpers
const secret = process.env.STRIPE_WEBHOOK_SECRET;
let evtN = 0;
function makeEvent(type, object, id = `evt_test_${tag}_${++evtN}`) {
  const payload = JSON.stringify({ id, object: 'event', type, created: now(), data: { object } });
  return { id, payload, header: Stripe.webhooks.generateTestHeaderString({ payload, secret }) };
}
const send = (e, headers = {}) => fetch(`${BASE}/webhooks/stripe`, {
  method: 'POST', body: e.payload, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': e.header, ...headers },
}).then(async (r) => ({ status: r.status, json: await r.json() }));
const eventRow = async (id) => (await adminPool.query('SELECT status, attempts FROM stripe_events WHERE id = $1', [id])).rows[0];

async function login(slug, email) {
  const res = await fetch(`${BASE}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, email, password: 'Password123!' }) });
  assert.equal(res.status, 200, `login ${email}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}
async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

// ----------------------------------------------------------------- fixtures
const { rows: tenants } = await adminPool.query("SELECT id, slug FROM tenants WHERE slug IN ('brightside-dental','northwind-physio','atlas-coworking')");
const T = Object.fromEntries(tenants.map((t) => [t.slug, t.id]));
const A = T['brightside-dental'], B = T['northwind-physio'], C = T['atlas-coworking'];
const custA = `cus_test_A_${tag}`, custB = `cus_test_B_${tag}`;

async function cleanup() {
  await adminPool.query('DELETE FROM subscriptions WHERE tenant_id = ANY($1)', [[A, B, C]]);
  await adminPool.query('DELETE FROM invoices WHERE tenant_id = ANY($1)', [[A, B, C]]);
  await adminPool.query("UPDATE tenants SET plan = 'free', stripe_customer_id = NULL WHERE id = ANY($1)", [[A, B, C]]);
  await adminPool.query("DELETE FROM stripe_events WHERE id LIKE 'evt_test_%'");
}
await cleanup();
await adminPool.query('UPDATE tenants SET stripe_customer_id = $1 WHERE id = $2', [custA, A]);
await adminPool.query('UPDATE tenants SET stripe_customer_id = $1 WHERE id = $2', [custB, B]);

const ownerA = await login('brightside-dental', 'owner@brightside.test');
const adminA = await login('brightside-dental', 'admin@brightside.test');
const memberA = await login('brightside-dental', 'frontdesk@brightside.test');
const ownerB = await login('northwind-physio', 'owner@northwind.test');
const ownerC = await login('atlas-coworking', 'owner@atlas.test');

const summary = async (cookie) => (await call(cookie, 'GET', '/billing')).json;
const planOf = async (id) => (await adminPool.query('SELECT plan FROM tenants WHERE id = $1', [id])).rows[0].plan;

console.log('\nWebhook security\n');

await check('missing signature is rejected (400 INVALID_SIGNATURE)', async () => {
  const e = makeEvent('customer.subscription.created', makeSub({ id: 'sub_x', customer: custA }));
  const r = await fetch(`${BASE}/webhooks/stripe`, { method: 'POST', body: e.payload, headers: { 'Content-Type': 'application/json' } });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, 'INVALID_SIGNATURE');
});

await check('wrong secret and tampered body are both rejected', async () => {
  const e = makeEvent('customer.subscription.created', makeSub({ id: 'sub_x', customer: custA }));
  const forged = Stripe.webhooks.generateTestHeaderString({ payload: e.payload, secret: 'whsec_attacker' });
  assert.equal((await send(e, { 'Stripe-Signature': forged })).status, 400);
  assert.equal((await send({ ...e, payload: e.payload.replace('sub_x', 'sub_y') })).status, 400);
  assert.equal(await planOf(A), 'free');                              // nothing was applied
});

await check('valid signature + unhandled event type -> 200 ignored', async () => {
  const r = await send(makeEvent('customer.created', { id: 'cus_1', customer: custA }));
  assert.equal(r.status, 200); assert.equal(r.json.outcome, 'ignored');
});

await check('event for a customer that is not ours is ignored and changes nothing', async () => {
  db.subs.sub_foreign = makeSub({ id: 'sub_foreign', customer: 'cus_someone_else' });
  const r = await send(makeEvent('customer.subscription.created', db.subs.sub_foreign));
  assert.equal(r.json.outcome, 'ignored_unknown_customer');
  assert.equal(await planOf(A), 'free'); assert.equal(await planOf(B), 'free');
});

console.log('\nSubscription lifecycle\n');

db.subs.sub_A1 = makeSub({ id: 'sub_A1', customer: custA, plan: 'pro' });
let createdEvent;
await check('subscription.created -> subscription stored, tenant plan = pro, UI summary correct', async () => {
  createdEvent = makeEvent('customer.subscription.created', db.subs.sub_A1);
  const r = await send(createdEvent);
  assert.equal(r.status, 200); assert.equal(r.json.outcome, 'processed');
  assert.equal(await planOf(A), 'pro');
  const s = await summary(ownerA);
  assert.equal(s.subscription.status, 'active'); assert.equal(s.subscription.plan, 'pro');
  assert.equal(s.subscription.interval, 'month'); assert.equal(s.subscription.amount, 2900);
  assert.equal((await call(ownerA, 'GET', '/auth/me')).json.tenant.plan, 'pro');
});

await check('DUPLICATE delivery of the same event is processed once', async () => {
  const again = await send(createdEvent);
  assert.equal(again.status, 200); assert.equal(again.json.outcome, 'duplicate');
  assert.equal((await eventRow(createdEvent.id)).attempts, 1);
});

await check('6 SIMULTANEOUS deliveries of one event: exactly one processed, five duplicates', async () => {
  const e = makeEvent('customer.subscription.updated', db.subs.sub_A1);
  const rs = await Promise.all(Array.from({ length: 6 }, () => send(e)));
  const outcomes = rs.map((r) => r.json.outcome).sort();
  assert.deepEqual(outcomes, ['duplicate', 'duplicate', 'duplicate', 'duplicate', 'duplicate', 'processed']);
  assert.equal((await eventRow(e.id)).attempts, 1);
});

await check('subscription.updated (cancel at period end) is reflected', async () => {
  db.subs.sub_A1.cancel_at_period_end = true;
  await send(makeEvent('customer.subscription.updated', db.subs.sub_A1));
  const s = await summary(ownerA);
  assert.equal(s.subscription.cancelAtPeriodEnd, true); assert.equal(s.plan, 'pro');   // still pro until the period ends
  db.subs.sub_A1.cancel_at_period_end = false;
  await send(makeEvent('customer.subscription.updated', db.subs.sub_A1));
});

await check('OUT-OF-ORDER: a stale event payload cannot overwrite newer state (we re-fetch)', async () => {
  const stale = { ...clone(db.subs.sub_A1), status: 'canceled' };       // what an old, delayed event claims
  await send(makeEvent('customer.subscription.updated', stale));
  assert.equal((await summary(ownerA)).subscription.status, 'active');
  assert.equal(await planOf(A), 'pro');
});

await check('invoice.paid stores the invoice; billing history is tenant-scoped', async () => {
  db.invoices.in_A1 = makeInvoice({ id: 'in_A1', customer: custA, subscription: 'sub_A1' });
  db.invoices.in_B1 = makeInvoice({ id: 'in_B1', customer: custB, subscription: 'sub_B1', total: 9900, amount_paid: 9900 });
  assert.equal((await send(makeEvent('invoice.paid', db.invoices.in_A1))).json.outcome, 'processed');
  assert.equal((await send(makeEvent('invoice.paid', db.invoices.in_B1))).json.outcome, 'processed');
  const a = (await call(ownerA, 'GET', '/billing/invoices')).json.data;
  assert.deepEqual(a.map((i) => i.id), ['in_A1']);
  assert.equal(a[0].total, 2900); assert.equal(a[0].status, 'paid'); assert.ok(a[0].hostedInvoiceUrl);
  assert.deepEqual((await call(ownerB, 'GET', '/billing/invoices')).json.data.map((i) => i.id), ['in_B1']);
});

await check('payment failure: status past_due keeps the plan (grace period) and shows in /auth/me', async () => {
  db.subs.sub_A1.status = 'past_due';
  db.invoices.in_A2 = makeInvoice({ id: 'in_A2', customer: custA, subscription: 'sub_A1', status: 'open', amount_paid: 0, amount_due: 2900 });
  await send(makeEvent('invoice.payment_failed', db.invoices.in_A2));
  await send(makeEvent('customer.subscription.updated', db.subs.sub_A1));
  const me = (await call(ownerA, 'GET', '/auth/me')).json.tenant;
  assert.equal(me.subscriptionStatus, 'past_due'); assert.equal(me.plan, 'pro');
  db.subs.sub_A1.status = 'active';
  await send(makeEvent('customer.subscription.updated', db.subs.sub_A1));
});

await check('a late event about an OLD ended subscription does not clobber the live one', async () => {
  db.subs.sub_old = makeSub({ id: 'sub_old', customer: custA, status: 'canceled' });
  await send(makeEvent('customer.subscription.deleted', db.subs.sub_old));
  assert.equal(await planOf(A), 'pro');
  assert.equal((await summary(ownerA)).subscription.status, 'active');
});

console.log('\nWebhook failures and retries\n');

await check('failure -> 500 and logged as failed; Stripe’s redelivery then succeeds (attempts = 2)', async () => {
  db.invoices.in_A3 = makeInvoice({ id: 'in_A3', customer: custA, subscription: 'sub_A1' });
  const e = makeEvent('invoice.paid', db.invoices.in_A3);
  db.failNext = Object.assign(new Error('upstream exploded'), { statusCode: 400 });   // not transient
  const first = await send(e);
  assert.equal(first.status, 500); assert.equal(first.json.error.code, 'WEBHOOK_PROCESSING_FAILED');
  assert.deepEqual(await eventRow(e.id), { status: 'failed', attempts: 1 });
  const second = await send(e);                                                        // Stripe retries the same event id
  assert.equal(second.status, 200); assert.equal(second.json.outcome, 'processed');
  assert.deepEqual(await eventRow(e.id), { status: 'processed', attempts: 2 });
  assert.ok((await call(ownerA, 'GET', '/billing/invoices')).json.data.some((i) => i.id === 'in_A3'));
});

await check('transient Stripe error is retried in-process with backoff (first delivery succeeds)', async () => {
  db.invoices.in_A4 = makeInvoice({ id: 'in_A4', customer: custA, subscription: 'sub_A1' });
  db.failNext = Object.assign(new Error('connection reset'), { type: 'StripeConnectionError' });
  const r = await send(makeEvent('invoice.paid', db.invoices.in_A4));
  assert.equal(r.status, 200); assert.equal(r.json.outcome, 'processed');
});

console.log('\nBilling API\n');

await check('permissions: member 403; admin can read but not change; owner can', async () => {
  assert.equal((await call(memberA, 'GET', '/billing')).status, 403);
  assert.equal((await call(adminA, 'GET', '/billing')).status, 200);
  assert.equal((await call(adminA, 'POST', '/billing/portal')).status, 403);
  assert.equal((await call(adminA, 'POST', '/billing/change-plan', { plan: 'enterprise' })).status, 403);
  assert.equal((await call(ownerA, 'GET', '/billing')).json.canManage, true);
  assert.equal((await call(adminA, 'GET', '/billing')).json.canManage, false);
});

await check('plans catalogue', async () => {
  const { plans } = (await call(ownerA, 'GET', '/billing/plans')).json;
  assert.deepEqual(plans.map((p) => p.id), ['free', 'pro', 'enterprise']);
  assert.equal(plans[1].prices.year, 29000);
});

await check('without a Stripe key: 503 BILLING_NOT_CONFIGURED (and the rest of the app still works)', async () => {
  setStripeClient(null);
  const r = await call(ownerB, 'POST', '/billing/checkout', { plan: 'pro', interval: 'month' });
  assert.equal(r.status, 503); assert.equal(r.json.error.code, 'BILLING_NOT_CONFIGURED');
  assert.equal((await call(ownerB, 'GET', '/billing')).json.configured, false);
  setStripeClient(fake);
});

await check('checkout: validation, forwards the idempotency key, never creates a second customer', async () => {
  assert.equal((await call(ownerB, 'POST', '/billing/checkout', { plan: 'free' })).status, 422);
  assert.equal((await call(ownerB, 'POST', '/billing/checkout', { plan: 'pro', interval: 'year', price: 'x' })).status, 422);
  const r = await call(ownerB, 'POST', '/billing/checkout', { plan: 'pro', interval: 'year' }, { 'Idempotency-Key': 'click-12345678' });
  assert.equal(r.status, 201); assert.match(r.json.url, /^https:\/\/checkout\.stripe\.test/);
  const [, params, opts] = calls.findLast((c) => c[0] === 'checkout');
  assert.equal(params.mode, 'subscription'); assert.equal(params.customer, custB);
  assert.equal(params.client_reference_id, B);
  assert.equal(params.line_items[0].price, 'price_slotwise_pro_year');
  assert.match(params.success_url, /\/app\/billing\?checkout=success&session_id=\{CHECKOUT_SESSION_ID\}$/);
  assert.equal(opts.idempotencyKey, `${B}:click-12345678`);
  assert.equal(calls.filter((c) => c[0] === 'customers.create').length, 0);   // B already had a customer
});

await check('checkout for a tenant without a customer creates exactly one and stores it', async () => {
  await call(ownerC, 'POST', '/billing/checkout', { plan: 'enterprise', interval: 'month' });
  await call(ownerC, 'POST', '/billing/checkout', { plan: 'pro', interval: 'month' });
  assert.equal(calls.filter((c) => c[0] === 'customers.create').length, 1);
  const { rows } = await adminPool.query('SELECT stripe_customer_id FROM tenants WHERE id = $1', [C]);
  assert.equal(rows[0].stripe_customer_id, `cus_test_new_${tag}`);
});

await check('checkout when already subscribed -> 409 ALREADY_SUBSCRIBED', async () => {
  const r = await call(ownerA, 'POST', '/billing/checkout', { plan: 'enterprise', interval: 'month' });
  assert.equal(r.status, 409); assert.equal(r.json.error.code, 'ALREADY_SUBSCRIBED');
});

await check('upgrade pro -> enterprise: prorated, and the UI is correct BEFORE any webhook', async () => {
  const r = await call(ownerA, 'POST', '/billing/change-plan', { plan: 'enterprise', interval: 'month' }, { 'Idempotency-Key': 'upgrade-12345678' });
  assert.equal(r.status, 200); assert.equal(r.json.plan, 'enterprise'); assert.equal(r.json.subscription.amount, 9900);
  const [, id, params] = calls.findLast((c) => c[0] === 'subscriptions.update');
  assert.equal(id, 'sub_A1'); assert.equal(params.proration_behavior, 'create_prorations');
  assert.deepEqual(params.items, [{ id: 'si_sub_A1', price: 'price_slotwise_enterprise_month' }]);
  assert.equal(await planOf(A), 'enterprise');
});

await check('same plan again is a no-op (idempotent)', async () => {
  const before = calls.filter((c) => c[0] === 'subscriptions.update').length;
  const r = await call(ownerA, 'POST', '/billing/change-plan', { plan: 'enterprise', interval: 'month' });
  assert.equal(r.status, 200);
  assert.equal(calls.filter((c) => c[0] === 'subscriptions.update').length, before);
});

await check('downgrade to Free = cancel at period end (keeps the paid plan until then); resume undoes it', async () => {
  const d = await call(ownerA, 'POST', '/billing/change-plan', { plan: 'free' });
  assert.equal(d.json.subscription.cancelAtPeriodEnd, true); assert.equal(d.json.plan, 'enterprise');
  const r = await call(ownerA, 'POST', '/billing/resume');
  assert.equal(r.json.subscription.cancelAtPeriodEnd, false);
});

await check('change-plan without a subscription -> 409 NO_SUBSCRIPTION', async () => {
  const r = await call(ownerC, 'POST', '/billing/change-plan', { plan: 'pro' });
  assert.equal(r.status, 409); assert.equal(r.json.error.code, 'NO_SUBSCRIPTION');
});

await check('portal: url for tenants with a customer; 409 NO_CUSTOMER otherwise', async () => {
  const ok = await call(ownerA, 'POST', '/billing/portal');
  assert.equal(ok.status, 201); assert.match(ok.json.url, /billing\.stripe\.test/);
  const [, p] = calls.findLast((c) => c[0] === 'portal');
  assert.equal(p.customer, custA); assert.match(p.return_url, /\/app\/billing\?portal=return$/);
  await adminPool.query('UPDATE tenants SET stripe_customer_id = NULL WHERE id = $1', [C]);
  assert.equal((await call(ownerC, 'POST', '/billing/portal')).json.error.code, 'NO_CUSTOMER');
});

await check('sync recovers state when webhooks never arrive (e.g. local dev without the Stripe CLI)', async () => {
  db.subs.sub_B1 = makeSub({ id: 'sub_B1', customer: custB, plan: 'pro', interval: 'year' });
  db.invoices.in_B2 = makeInvoice({ id: 'in_B2', customer: custB, subscription: 'sub_B1', total: 29000, amount_paid: 29000 });
  assert.equal(await planOf(B), 'free');
  const r = await call(ownerB, 'POST', '/billing/sync');
  assert.equal(r.status, 200); assert.equal(r.json.plan, 'pro'); assert.equal(r.json.subscription.interval, 'year');
  assert.ok((await call(ownerB, 'GET', '/billing/invoices')).json.data.some((i) => i.id === 'in_B2'));
});

await check('tenant isolation: tenant A’s billing is unaffected by everything done to B', async () => {
  const s = await summary(ownerA);
  assert.equal(s.plan, 'enterprise');
  assert.ok(!(await call(ownerA, 'GET', '/billing/invoices')).json.data.some((i) => i.id.startsWith('in_B')));
});

await cleanup();
server.close(); await pool.end(); await adminPool.end();
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) FAILED\n` : `\nAll ${results.length} billing checks passed ✅\n`);
process.exit(failed ? 1 : 0);
