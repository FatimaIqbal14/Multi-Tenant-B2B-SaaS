// Single source of truth for plans. Amounts are in cents (USD) and must match what
// `npm run stripe:setup` creates in Stripe. Limits are descriptive for now (not enforced yet).
export const INTERVALS = ['month', 'year'];
export const PAID_PLANS = ['pro', 'enterprise'];
export const PLAN_RANK = { free: 0, pro: 1, enterprise: 2 };

export const PLANS = {
  free: {
    id: 'free', name: 'Free', tagline: 'For trying Slotwise with a small team',
    prices: { month: 0, year: 0 },
    features: ['Up to 3 team members', '50 bookings per month', 'Calendar and list views', 'Community support'],
  },
  pro: {
    id: 'pro', name: 'Pro', tagline: 'For growing teams that live in their calendar', popular: true,
    prices: { month: 2900, year: 29000 },
    features: ['Up to 15 team members', '1,000 bookings per month', 'Everything in Free', 'Priority email support'],
  },
  enterprise: {
    id: 'enterprise', name: 'Enterprise', tagline: 'For organizations with many locations',
    prices: { month: 9900, year: 99000 },
    features: ['Unlimited team members', 'Unlimited bookings', 'Everything in Pro', 'Dedicated support'],
  },
};

/** The Stripe Price for a plan is found by this stable key, so no price ids need to be copied around. */
export const lookupKey = (plan, interval) => `slotwise_${plan}_${interval}`;

export function parseLookupKey(key) {
  const m = /^slotwise_(free|pro|enterprise)_(month|year)$/.exec(key ?? '');
  return m ? { plan: m[1], interval: m[2] } : null;
}

export const planCatalog = () => Object.values(PLANS).map((p) => ({
  ...p,
  savingsYearly: p.prices.month ? p.prices.month * 12 - p.prices.year : 0,
}));
