// One-time setup for YOUR Stripe account (test mode). Safe to run again: it never creates duplicates.
//   npm run stripe:setup
// Creates a Product + monthly/yearly Prices for each paid plan, each with a stable lookup key
// (slotwise_pro_month ...), so the app finds prices by key and no price ids need copying.
import { env } from '../src/config/env.js';
import { Stripe } from '../src/billing/stripeClient.js';
import { INTERVALS, PAID_PLANS, PLANS, lookupKey } from '../src/billing/plans.js';

if (!env.STRIPE_SECRET_KEY) {
  console.error('\n❌ STRIPE_SECRET_KEY is not set in .env.\n   Get a TEST key at https://dashboard.stripe.com/test/apikeys (starts with sk_test_)\n');
  process.exit(1);
}
if (env.STRIPE_SECRET_KEY.includes('_live_')) {
  console.error('\n❌ That is a LIVE key. This script is for test mode only. Use an sk_test_ key.\n');
  process.exit(1);
}

const stripe = new Stripe(env.STRIPE_SECRET_KEY);

for (const planId of PAID_PLANS) {
  const plan = PLANS[planId];
  const keys = INTERVALS.map((i) => lookupKey(planId, i));
  const { data: existing } = await stripe.prices.list({ lookup_keys: keys, active: true, limit: 10 });

  let productId = existing[0] && (typeof existing[0].product === 'string' ? existing[0].product : existing[0].product.id);
  if (!productId) {
    const product = await stripe.products.create({
      name: `Slotwise ${plan.name}`, description: plan.tagline, metadata: { slotwise_plan: planId },
    });
    productId = product.id;
    console.log(`✔ created product  Slotwise ${plan.name}`);
  }

  for (const interval of INTERVALS) {
    const key = lookupKey(planId, interval);
    if (existing.some((p) => p.lookup_key === key)) { console.log(`• price exists    ${key}`); continue; }
    await stripe.prices.create({
      product: productId, currency: 'usd', unit_amount: plan.prices[interval],
      recurring: { interval }, lookup_key: key, nickname: `${plan.name} (${interval}ly)`,
      metadata: { slotwise_plan: planId, slotwise_interval: interval },
    });
    console.log(`✔ created price    ${key}  $${plan.prices[interval] / 100}/${interval}`);
  }
}

// Customer portal (update card, view invoices, cancel). Created as a separate configuration so
// it works without touching dashboard settings.
if (!env.STRIPE_PORTAL_CONFIGURATION_ID) {
  try {
    const portal = await stripe.billingPortal.configurations.create({
      business_profile: { headline: 'Manage your Slotwise subscription' },
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        customer_update: { enabled: true, allowed_updates: ['email', 'name'] },
        subscription_cancel: { enabled: true, mode: 'at_period_end' },
      },
    });
    console.log(`\n✔ created customer portal configuration.\n  Add this line to your .env:\n\n  STRIPE_PORTAL_CONFIGURATION_ID=${portal.id}\n`);
  } catch (err) {
    console.log(`\n⚠ Couldn't create the portal configuration automatically (${err.message}).\n  Open https://dashboard.stripe.com/test/settings/billing/portal and click "Save".\n`);
  }
}

console.log('Done. Next: run `stripe listen --forward-to localhost:4000/api/webhooks/stripe` and put the whsec_ it prints in .env.');
