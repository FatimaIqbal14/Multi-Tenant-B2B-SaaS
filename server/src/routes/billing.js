import { z } from 'zod';
import { asyncRouter } from '../lib/asyncRouter.js';
import { withTenant } from '../db/pool.js';
import { env } from '../config/env.js';
import { HttpError } from '../lib/httpError.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { getStripe } from '../billing/stripeClient.js';
import { INTERVALS, PAID_PLANS, PLANS, lookupKey, planCatalog } from '../billing/plans.js';
import { ENTITLED, applyInvoice, applySubscription } from '../billing/sync.js';

const router = asyncRouter();
router.use(requireAuth);

const only = (...roles) => (req, _res, next) =>
  roles.includes(req.auth.role) ? next() : next(new HttpError(403, `Only an organization ${roles.join(' or ')} can do that.`));
const ownerOnly = only('owner');
const ownerOrAdmin = only('owner', 'admin');

function stripeOrThrow() {
  const stripe = getStripe();
  if (!stripe) {
    throw new HttpError(503, 'Billing isn’t configured on this server yet. Add STRIPE_SECRET_KEY to .env (see the README).',
      undefined, 'BILLING_NOT_CONFIGURED');
  }
  return stripe;
}

const keyFor = (req, tenantId) => {
  const k = req.get('Idempotency-Key');
  return k ? { idempotencyKey: `${tenantId}:${k}`.slice(0, 255) } : undefined;   // forwarded so Stripe also dedupes
};

async function priceFor(stripe, plan, interval) {
  const { data } = await stripe.prices.list({ lookup_keys: [lookupKey(plan, interval)], active: true, limit: 1 });
  if (!data[0]) {
    throw new HttpError(503, `The ${PLANS[plan].name} ${interval}ly price doesn’t exist in Stripe yet. Run \`npm run stripe:setup\` once.`,
      undefined, 'BILLING_NOT_SET_UP');
  }
  return data[0];
}

// --------------------------------------------------------------- summary
async function loadState(tenantId) {
  return withTenant(tenantId, async (db) => {
    const { rows: [tenant] } = await db.query('SELECT name, plan, stripe_customer_id FROM tenants');
    const { rows: [sub] } = await db.query('SELECT * FROM subscriptions');
    return { tenant, sub };
  });
}

function toSummary({ tenant, sub }, role) {
  return {
    configured: Boolean(getStripe()),
    webhooksConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET),
    canManage: role === 'owner',
    plan: tenant.plan,
    hasCustomer: Boolean(tenant.stripe_customer_id),
    subscription: sub && {
      status: sub.status,
      plan: sub.plan,
      interval: sub.interval,
      amount: sub.plan && sub.interval ? PLANS[sub.plan].prices[sub.interval] : null,
      cancelAtPeriodEnd: sub.cancel_at_period_end,
      currentPeriodEnd: sub.current_period_end?.toISOString() ?? null,
      updatedAt: sub.updated_at.toISOString(),
    },
  };
}

router.get('/plans', (_req, res) => res.json({ plans: planCatalog(), currency: 'usd' }));

router.get('/', ownerOrAdmin, async (req, res) => {
  res.json(toSummary(await loadState(req.auth.tenantId), req.auth.role));
});

router.get('/invoices', ownerOrAdmin, async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 24, 100);
  const rows = await withTenant(req.auth.tenantId, (db) =>
    db.query("SELECT * FROM invoices WHERE status <> 'draft' ORDER BY created_at DESC LIMIT $1", [limit]));
  res.json({
    data: rows.rows.map((i) => ({
      id: i.id, number: i.number, status: i.status, currency: i.currency, total: i.total,
      amountPaid: i.amount_paid, amountDue: i.amount_due, description: i.description,
      billingReason: i.billing_reason, hostedInvoiceUrl: i.hosted_invoice_url, pdfUrl: i.invoice_pdf,
      periodStart: i.period_start?.toISOString() ?? null, periodEnd: i.period_end?.toISOString() ?? null,
      createdAt: i.created_at.toISOString(),
    })),
  });
});

// -------------------------------------------------------------- checkout
const planChoice = z.object({
  plan: z.enum(PAID_PLANS),
  interval: z.enum(INTERVALS).default('month'),
}).strict();

router.post('/checkout', ownerOnly, validate(planChoice), async (req, res) => {
  const stripe = stripeOrThrow();
  const { tenantId, userId } = req.auth;
  const { plan, interval } = req.body;

  const { tenant, sub } = await loadState(tenantId);
  if (sub && ENTITLED.has(sub.status)) {
    throw new HttpError(409, 'This organization already has a subscription. Use “Change plan” instead.', undefined, 'ALREADY_SUBSCRIBED');
  }

  // 1) Make sure the tenant has a Stripe customer (created once; Stripe dedupes concurrent clicks).
  let customerId = tenant.stripe_customer_id;
  if (!customerId) {
    const { rows: [user] } = await withTenant(tenantId, (db) => db.query('SELECT email FROM users WHERE id = $1', [userId]));
    const customer = await stripe.customers.create(
      { name: tenant.name, email: user?.email, metadata: { tenant_id: tenantId } },
      { idempotencyKey: `slotwise-customer-${tenantId}` });
    customerId = await withTenant(tenantId, async (db) => {
      await db.query('UPDATE tenants SET stripe_customer_id = $1 WHERE stripe_customer_id IS NULL', [customer.id]);
      return (await db.query('SELECT stripe_customer_id FROM tenants')).rows[0].stripe_customer_id;
    });
  }

  // 2) Hosted Stripe Checkout. Card details never touch our servers.
  const price = await priceFor(stripe, plan, interval);
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [{ price: price.id, quantity: 1 }],
    client_reference_id: tenantId,
    allow_promotion_codes: true,
    metadata: { tenant_id: tenantId },
    subscription_data: { metadata: { tenant_id: tenantId, plan, interval } },
    success_url: `${env.CLIENT_ORIGIN}/app/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.CLIENT_ORIGIN}/app/billing/plans?checkout=cancelled`,
  }, keyFor(req, tenantId));

  res.status(201).json({ url: session.url });
});

// ----------------------------------------------------------- change plan
const changeSchema = z.object({
  plan: z.enum(['free', ...PAID_PLANS]),
  interval: z.enum(INTERVALS).optional(),
}).strict();

async function requireLiveSubscription(tenantId) {
  const state = await loadState(tenantId);
  if (!state.sub || !ENTITLED.has(state.sub.status)) {
    throw new HttpError(409, 'There’s no active subscription to change. Choose a plan to subscribe first.', undefined, 'NO_SUBSCRIPTION');
  }
  return state;
}

/** Store Stripe's answer right away so the UI is correct even before the webhook arrives. */
const store = (tenantId, stripeSub) => withTenant(tenantId, (db) => applySubscription(db, tenantId, stripeSub));

router.post('/change-plan', ownerOnly, validate(changeSchema), async (req, res) => {
  const stripe = stripeOrThrow();
  const { tenantId } = req.auth;
  const { plan } = req.body;
  const { sub } = await requireLiveSubscription(tenantId);

  let updated;
  if (plan === 'free') {
    // Downgrading to Free = cancel at the end of the paid period. They keep what they paid for.
    updated = await stripe.subscriptions.update(sub.stripe_subscription_id, { cancel_at_period_end: true }, keyFor(req, tenantId));
  } else {
    const interval = req.body.interval ?? sub.interval ?? 'month';
    const price = await priceFor(stripe, plan, interval);
    if (price.id === sub.stripe_price_id && !sub.cancel_at_period_end) {
      return res.json(toSummary(await loadState(tenantId), req.auth.role));   // already on it: nothing to do
    }
    updated = await stripe.subscriptions.update(sub.stripe_subscription_id, {
      items: [{ id: sub.stripe_item_id, price: price.id }],
      proration_behavior: 'create_prorations',
      cancel_at_period_end: false,
    }, keyFor(req, tenantId));
  }

  await store(tenantId, updated);
  res.json(toSummary(await loadState(tenantId), req.auth.role));
});

router.post('/resume', ownerOnly, async (req, res) => {
  const stripe = stripeOrThrow();
  const { tenantId } = req.auth;
  const { sub } = await requireLiveSubscription(tenantId);
  const updated = await stripe.subscriptions.update(sub.stripe_subscription_id, { cancel_at_period_end: false }, keyFor(req, tenantId));
  await store(tenantId, updated);
  res.json(toSummary(await loadState(tenantId), req.auth.role));
});

// ---------------------------------------------------------------- portal
router.post('/portal', ownerOnly, async (req, res) => {
  const stripe = stripeOrThrow();
  const { tenant } = await loadState(req.auth.tenantId);
  if (!tenant.stripe_customer_id) {
    throw new HttpError(409, 'Subscribe to a plan first; then you can manage payment methods here.', undefined, 'NO_CUSTOMER');
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: tenant.stripe_customer_id,
    return_url: `${env.CLIENT_ORIGIN}/app/billing?portal=return`,
    ...(env.STRIPE_PORTAL_CONFIGURATION_ID && { configuration: env.STRIPE_PORTAL_CONFIGURATION_ID }),
  });
  res.status(201).json({ url: session.url });
});

// ------------------------------------------------------------------ sync
// Pull the latest state from Stripe. Used right after Checkout (in case the webhook is slow or not
// reachable, e.g. local development without the Stripe CLI) and as a manual "refresh".
router.post('/sync', ownerOrAdmin, async (req, res) => {
  const stripe = stripeOrThrow();
  const { tenantId } = req.auth;
  const { tenant } = await loadState(tenantId);

  if (tenant.stripe_customer_id) {
    const [subs, invoices] = await Promise.all([
      stripe.subscriptions.list({ customer: tenant.stripe_customer_id, status: 'all', limit: 10 }),
      stripe.invoices.list({ customer: tenant.stripe_customer_id, limit: 24 }),
    ]);
    const current = subs.data.find((s) => ENTITLED.has(s.status)) ?? [...subs.data].sort((a, b) => b.created - a.created)[0];
    await withTenant(tenantId, async (db) => {
      if (current) await applySubscription(db, tenantId, current);
      for (const inv of invoices.data) await applyInvoice(db, tenantId, inv);
    });
  }
  res.json(toSummary(await loadState(tenantId), req.auth.role));
});

export default router;
