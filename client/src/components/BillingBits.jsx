import { fmtDate } from '../lib/dates.js';

const TONES = {
  good: 'bg-harbor/10 text-harbor',
  warn: 'bg-signal/25 text-[#7A5200]',
  bad: 'bg-danger/10 text-danger',
  muted: 'bg-ink/10 text-ink/60',
};

export function Pill({ tone = 'muted', children }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
}

const DAY = { month: 'short', day: 'numeric', year: 'numeric' };
export const shortDate = (d) => fmtDate(d, DAY);

/** Human label + colour for a subscription. `cancelAtPeriodEnd` wins because it is what the owner should notice. */
export function subscriptionPill(sub) {
  if (!sub) return { tone: 'muted', label: 'Free' };
  if (sub.cancelAtPeriodEnd && ['active', 'trialing'].includes(sub.status)) return { tone: 'warn', label: `Ends ${shortDate(sub.currentPeriodEnd)}` };
  return ({
    active: { tone: 'good', label: 'Active' },
    trialing: { tone: 'good', label: 'Trial' },
    past_due: { tone: 'bad', label: 'Payment failed' },
    incomplete: { tone: 'warn', label: 'Awaiting payment' },
    unpaid: { tone: 'bad', label: 'Unpaid' },
    canceled: { tone: 'muted', label: 'Canceled' },
  })[sub.status] ?? { tone: 'muted', label: sub.status };
}

export const INVOICE_STATUS = {
  paid: { tone: 'good', label: 'Paid' },
  open: { tone: 'warn', label: 'Unpaid' },
  void: { tone: 'muted', label: 'Void' },
  uncollectible: { tone: 'bad', label: 'Uncollectible' },
};

export const planLabel = (id) => (id ? id[0].toUpperCase() + id.slice(1) : 'Free');
