import { withTransaction, setTenant, pool } from '../db/pool.js';
import { withRetry } from '../lib/retry.js';
import { getStripe } from './stripeClient.js';
import { applySubscription, applyInvoice } from './sync.js';

const SUBSCRIPTION_EVENTS = new Set([
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed',
]);
const INVOICE_EVENTS = new Set([
  'invoice.created', 'invoice.finalized', 'invoice.updated', 'invoice.paid', 'invoice.payment_succeeded',
  'invoice.payment_failed', 'invoice.voided', 'invoice.marked_uncollectible',
]);
const CHECKOUT_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);

export const isHandled = (type) => SUBSCRIPTION_EVENTS.has(type) || INVOICE_EVENTS.has(type) || CHECKOUT_EVENTS.has(type);

const customerOf = (obj) => (typeof obj.customer === 'string' ? obj.customer : obj.customer?.id);

/**
 * The event only tells us WHAT changed. To learn the current truth we re-fetch the object from Stripe.
 * That makes handlers immune to out-of-order delivery and to payload differences between API versions.
 * If the object no longer exists (404) we fall back to the payload.
 */
async function fetchLatest(retrieve, id, fallback) {
  try {
    return await retrieve(id);
  } catch (err) {
    if (err.statusCode === 404) return fallback;
    throw err;
  }
}

async function handle(db, event, tenantId) {
  const stripe = getStripe();
  const obj = event.data.object;

  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    const sub = await fetchLatest((id) => stripe.subscriptions.retrieve(id), obj.id, obj);
    return applySubscription(db, tenantId, sub);
  }
  if (INVOICE_EVENTS.has(event.type)) {
    const inv = await fetchLatest((id) => stripe.invoices.retrieve(id), obj.id, obj);
    return applyInvoice(db, tenantId, inv);
  }
  if (CHECKOUT_EVENTS.has(event.type)) {
    // Activate immediately instead of waiting for customer.subscription.created to arrive.
    if (obj.mode === 'subscription' && obj.subscription) {
      const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id;
      return applySubscription(db, tenantId, await stripe.subscriptions.retrieve(subId));
    }
  }
  return { applied: false, reason: 'nothing_to_do' };
}

/**
 * Process one verified Stripe event exactly once.
 *
 *   one transaction:  claim event id (row lock)  ->  find tenant  ->  re-fetch from Stripe  ->  write  ->  mark done
 *
 * - duplicate deliveries      -> 'duplicate' (already processed; nothing is written)
 * - simultaneous duplicates   -> the second waits on the row lock, then sees 'processed'
 * - failure                   -> the transaction rolls back, the failure is logged, and we throw so the
 *                                webhook answers 500 and Stripe redelivers with its own backoff
 * - transient errors (deadlock, dropped connection, Stripe 5xx) are also retried here first
 */
export async function processStripeEvent(event) {
  if (!isHandled(event.type)) return 'ignored';

  try {
    return await withRetry(() => withTransaction(async (db) => {
      const { rows: [claim] } = await db.query('SELECT stripe_event_begin($1, $2) AS action', [event.id, event.type]);
      if (claim.action === 'duplicate') return 'duplicate';

      const customer = customerOf(event.data.object);
      const { rows: [found] } = await db.query('SELECT tenant_id_for_stripe_customer($1) AS id', [customer ?? '']);
      if (!found?.id) {                         // an event for a customer that isn't ours (e.g. `stripe trigger` fixtures)
        await db.query('SELECT stripe_event_done($1)', [event.id]);
        return 'ignored_unknown_customer';
      }

      await setTenant(db, found.id);            // RLS now applies for everything below
      await handle(db, event, found.id);
      await db.query('SELECT stripe_event_done($1)', [event.id]);
      return 'processed';
    }));
  } catch (err) {
    await pool.query('SELECT stripe_event_failed($1, $2, $3)', [event.id, event.type, err.message]).catch(() => {});
    throw err;
  }
}
