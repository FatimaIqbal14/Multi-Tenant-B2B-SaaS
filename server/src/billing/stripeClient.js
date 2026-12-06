import Stripe from 'stripe';
import { env } from '../config/env.js';

// The SDK is pinned (package.json) so the API version, and therefore the shape of every
// response we parse, is fixed no matter which version the Stripe account defaults to.
let client = env.STRIPE_SECRET_KEY
  ? new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, appInfo: { name: 'Slotwise', version: '0.3.0' } })
  : null;

/** null when STRIPE_SECRET_KEY isn't set; billing endpoints then answer 503 BILLING_NOT_CONFIGURED. */
export const getStripe = () => client;

/** Tests inject a fake client here. */
export const setStripeClient = (fake) => { client = fake; };

export { Stripe };
