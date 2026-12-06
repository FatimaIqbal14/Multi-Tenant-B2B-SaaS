import { parseLookupKey } from './plans.js';

// Statuses in which a tenant keeps its paid plan. `past_due` is a grace period: Stripe is still retrying the card.
export const ENTITLED = new Set(['active', 'trialing', 'past_due']);

const ts = (seconds) => (seconds ? new Date(seconds * 1000) : null);
const idOf = (v) => (typeof v === 'string' ? v : v?.id ?? null);

/** Flatten a Stripe Subscription. Tolerates the field moving between API versions. */
export function describeSubscription(sub) {
  const item = sub.items?.data?.[0];
  const price = item?.price;
  const parsed = parseLookupKey(price?.lookup_key);
  return {
    id: sub.id,
    itemId: item?.id ?? null,
    priceId: price?.id ?? null,
    plan: parsed?.plan ?? price?.metadata?.slotwise_plan ?? null,
    interval: parsed?.interval ?? price?.recurring?.interval ?? null,
    status: sub.status,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
    currentPeriodEnd: ts(sub.current_period_end ?? item?.current_period_end),
    customer: idOf(sub.customer),
  };
}

/**
 * Store a subscription and derive the tenant's plan from it.
 * Must run inside withTenant()/setTenant(). Safe to call any number of times with the same data.
 */
export async function applySubscription(db, tenantId, stripeSub) {
  const d = describeSubscription(stripeSub);

  const { rows: [current] } = await db.query(
    'SELECT stripe_subscription_id, status FROM subscriptions WHERE tenant_id = $1 FOR UPDATE', [tenantId]);

  // A late event about an OLD, ended subscription must not clobber the current live one.
  if (current && current.stripe_subscription_id !== d.id && ENTITLED.has(current.status) && !ENTITLED.has(d.status)) {
    return { applied: false, reason: 'stale_subscription' };
  }

  await db.query(
    `INSERT INTO subscriptions (tenant_id, stripe_subscription_id, stripe_item_id, stripe_price_id, plan, interval,
                                status, cancel_at_period_end, current_period_end)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (tenant_id) DO UPDATE SET
       stripe_subscription_id = EXCLUDED.stripe_subscription_id, stripe_item_id = EXCLUDED.stripe_item_id,
       stripe_price_id = EXCLUDED.stripe_price_id, plan = EXCLUDED.plan, interval = EXCLUDED.interval,
       status = EXCLUDED.status, cancel_at_period_end = EXCLUDED.cancel_at_period_end,
       current_period_end = EXCLUDED.current_period_end`,
    [tenantId, d.id, d.itemId, d.priceId, d.plan, d.interval, d.status, d.cancelAtPeriodEnd, d.currentPeriodEnd]);

  if (ENTITLED.has(d.status)) {
    if (d.plan) await db.query('UPDATE tenants SET plan = $1 WHERE id = $2', [d.plan, tenantId]);
  } else {
    await db.query("UPDATE tenants SET plan = 'free' WHERE id = $1", [tenantId]);   // canceled, unpaid, incomplete...
  }
  return { applied: true, plan: ENTITLED.has(d.status) ? d.plan : 'free', status: d.status };
}

/** Store an invoice for billing history. Idempotent (upsert by Stripe invoice id). */
export async function applyInvoice(db, tenantId, inv) {
  if (inv.status === 'draft') return { applied: false, reason: 'draft' };
  const line = inv.lines?.data?.[0];
  const subscription = idOf(inv.subscription) ?? idOf(inv.parent?.subscription_details?.subscription);

  await db.query(
    `INSERT INTO invoices (id, tenant_id, stripe_subscription_id, number, status, currency, total, amount_due, amount_paid,
                           billing_reason, description, hosted_invoice_url, invoice_pdf, period_start, period_end, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (id) DO UPDATE SET
       status = EXCLUDED.status, number = EXCLUDED.number, total = EXCLUDED.total, amount_due = EXCLUDED.amount_due,
       amount_paid = EXCLUDED.amount_paid, hosted_invoice_url = EXCLUDED.hosted_invoice_url,
       invoice_pdf = EXCLUDED.invoice_pdf, description = EXCLUDED.description`,
    [inv.id, tenantId, subscription, inv.number ?? null, inv.status, inv.currency, inv.total, inv.amount_due, inv.amount_paid,
     inv.billing_reason ?? null, line?.description ?? inv.description ?? null, inv.hosted_invoice_url ?? null,
     inv.invoice_pdf ?? null, ts(inv.period_start), ts(inv.period_end), ts(inv.created) ?? new Date()]);
  return { applied: true };
}
