import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Modal from '../components/Modal.jsx';
import { Pill, planLabel, shortDate } from '../components/BillingBits.jsx';
import { ErrorState, ListSkeleton } from '../components/States.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { money } from '../lib/money.js';
import { useApi } from '../lib/useApi.js';
import { useBilling } from '../lib/useBilling.js';
import { useToast } from '../lib/toast.jsx';

const RANK = { free: 0, pro: 1, enterprise: 2 };
const isLive = (s) => s && ['active', 'trialing', 'past_due'].includes(s.status);

/** What the button on a plan card does, given the tenant's current subscription. */
function actionFor(plan, interval, summary) {
  const sub = summary.subscription;
  const live = isLive(sub);
  if (!live) {
    return plan.id === 'free'
      ? { kind: 'none', label: 'Current plan', disabled: true }
      : { kind: 'checkout', label: `Upgrade to ${plan.name}` };
  }
  if (plan.id === 'free') {
    return sub.cancelAtPeriodEnd
      ? { kind: 'none', label: 'Downgrade scheduled', disabled: true }
      : { kind: 'change', label: 'Downgrade to Free', tone: 'down' };
  }
  if (sub.plan === plan.id && sub.interval === interval && !sub.cancelAtPeriodEnd) return { kind: 'none', label: 'Current plan', disabled: true };
  if (sub.plan === plan.id) return { kind: 'change', label: `Switch to ${interval === 'year' ? 'yearly' : 'monthly'} billing`, tone: 'same' };
  return RANK[plan.id] > RANK[sub.plan]
    ? { kind: 'change', label: `Upgrade to ${plan.name}`, tone: 'up' }
    : { kind: 'change', label: `Downgrade to ${plan.name}`, tone: 'down' };
}

function explain(action, plan, interval, summary) {
  const sub = summary.subscription;
  if (plan.id === 'free') return `You keep your ${planLabel(sub.plan)} plan until ${shortDate(sub.currentPeriodEnd)}, then move to Free. You can change your mind before then.`;
  if (action.tone === 'up') return 'Your plan changes immediately. You’re charged only the prorated difference for the rest of this billing period.';
  if (action.tone === 'down') return 'Your plan changes immediately. The unused time on your current plan is credited toward your next invoice.';
  return `Your billing switches to ${interval === 'year' ? 'yearly' : 'monthly'} now, with the unused time prorated.`;
}

export default function PlansPage() {
  const toast = useToast();
  const nav = useNavigate();
  const { refresh: refreshSession } = useAuth();
  const [params, setParams] = useSearchParams();
  const plans = useApi(() => api.getPlans(), []);
  const { summary, error, load } = useBilling({ invoices: false });
  const [interval, setIntervalValue] = useState('month');
  const [confirm, setConfirm] = useState(null);     // { plan, action }
  const [busy, setBusy] = useState('');
  const keyRef = useRef(null);                      // one idempotency key per confirmed action (reused for retries)

  useEffect(() => {
    if (params.get('checkout') === 'cancelled') {
      toast.info('Checkout cancelled', 'No charge was made.');
      setParams({}, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (summary?.subscription?.interval) setIntervalValue(summary.subscription.interval); }, [summary?.subscription?.interval]);

  if (plans.error && !plans.data) return <div className="mx-auto max-w-5xl"><ErrorState error={plans.error} onRetry={plans.reload} /></div>;
  if (error && !summary) return <div className="mx-auto max-w-5xl"><ErrorState error={error} onRetry={load} /></div>;
  if (!plans.data || !summary) return <div className="mx-auto max-w-5xl"><ListSkeleton rows={3} /></div>;

  const disabledReason = !summary.configured ? 'Stripe isn’t configured on this server.' : !summary.canManage ? 'Only the organization owner can change plans.' : '';

  async function startCheckout(plan) {
    setBusy(plan.id);
    try {
      const { url } = await api.startCheckout({ plan: plan.id, interval }, crypto.randomUUID());
      window.location.href = url;                  // hosted Stripe Checkout: card details never touch our servers
    } catch (e) { setBusy(''); toast.fromError(e); }
  }

  async function applyChange() {
    const { plan } = confirm;
    setBusy('confirm');
    try {
      await api.changePlan({ plan: plan.id, ...(plan.id !== 'free' && { interval }) }, keyRef.current);
      await refreshSession();
      toast.success(plan.id === 'free' ? 'Downgrade scheduled' : `You’re on ${plan.name}`, plan.id === 'free' ? 'Your plan moves to Free at the end of the billing period.' : 'Your plan has been updated.');
      nav('/app/billing');
    } catch (e) { toast.fromError(e, applyChange); } finally { setBusy(''); }
  }

  const openConfirm = (plan, action) => { keyRef.current = crypto.randomUUID(); setConfirm({ plan, action }); };

  return (
    <div className="mx-auto max-w-5xl">
      <Link to="/app/billing" className="link text-sm">← Back to billing</Link>
      <div className="mb-6 mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Choose your plan</h1>
          <p className="mt-1 text-[15px] text-ink/70">Switch or cancel any time. Upgrades are prorated.</p>
        </div>
        <div role="group" aria-label="Billing interval" className="inline-flex rounded-lg border border-line bg-white p-1 text-sm font-semibold">
          {[['month', 'Monthly'], ['year', 'Yearly']].map(([value, label]) => (
            <button key={value} onClick={() => setIntervalValue(value)} aria-pressed={interval === value}
              className={`rounded-md px-4 py-2 ${interval === value ? 'bg-harbor text-white' : 'text-ink/70 hover:bg-mist'}`}>
              {label}{value === 'year' && <span className="ml-1.5 text-xs font-medium opacity-80">2 months free</span>}
            </button>
          ))}
        </div>
      </div>

      {disabledReason && <p role="note" className="mb-5 rounded-lg bg-mist p-3 text-sm text-ink/70">{disabledReason}</p>}

      <div className="grid gap-5 md:grid-cols-3">
        {plans.data.plans.map((plan) => {
          const action = actionFor(plan, interval, summary);
          const isCurrent = summary.plan === plan.id;
          const price = plan.prices[interval];
          return (
            <section key={plan.id} aria-labelledby={`plan-${plan.id}`}
              className={`relative flex flex-col rounded-2xl border bg-white p-6 ${plan.popular ? 'border-signal ring-2 ring-signal/60' : 'border-line'}`}>
              {plan.popular && <span className="absolute -top-3 left-6 rounded-full bg-signal px-3 py-0.5 text-xs font-bold text-harbor">Most popular</span>}
              <div className="flex items-center justify-between">
                <h2 id={`plan-${plan.id}`} className="text-lg font-semibold">{plan.name}</h2>
                {isCurrent && <Pill tone="good">Your plan</Pill>}
              </div>
              <p className="mt-1 min-h-[40px] text-sm text-ink/60">{plan.tagline}</p>
              <p className="mt-4"><span className="text-4xl font-semibold tracking-tight">{money(price)}</span><span className="text-ink/60"> / {interval}</span></p>
              <ul className="mt-5 flex-1 space-y-2 text-[15px]">
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2"><span aria-hidden="true" className="mt-0.5 text-harbor-500">✓</span>{f}</li>
                ))}
              </ul>
              <button
                className={`mt-6 ${action.disabled ? 'rounded-lg border border-line bg-mist px-4 py-3 text-[15px] font-semibold text-ink/50' : 'btn'}`}
                disabled={action.disabled || Boolean(disabledReason) || Boolean(busy)}
                onClick={() => (action.kind === 'checkout' ? startCheckout(plan) : openConfirm(plan, action))}
              >
                {busy === plan.id ? 'Redirecting to Stripe…' : action.label}
              </button>
            </section>
          );
        })}
      </div>
      <p className="mt-6 text-center text-xs text-ink/50">Payments are processed by Stripe. Test mode: use card 4242 4242 4242 4242, any future date, any CVC.</p>

      {confirm && (
        <Modal
          title={confirm.action.label}
          onClose={() => !busy && setConfirm(null)}
          footer={
            <div className="flex gap-3">
              <button className="w-1/3 rounded-lg border border-line bg-white px-4 py-3 text-[15px] font-semibold hover:bg-mist" onClick={() => setConfirm(null)} disabled={busy === 'confirm'}>Cancel</button>
              <button className="btn" onClick={applyChange} disabled={busy === 'confirm'}>{busy === 'confirm' ? 'Updating…' : 'Confirm'}</button>
            </div>
          }
        >
          <p className="text-[15px]">
            {confirm.plan.id === 'free' ? 'Move to the Free plan' : <>Switch to <strong>{confirm.plan.name}</strong> at <strong>{money(confirm.plan.prices[interval])} / {interval}</strong></>}
          </p>
          <p className="mt-3 rounded-lg bg-mist p-3 text-sm text-ink/70">{explain(confirm.action, confirm.plan, interval, summary)}</p>
        </Modal>
      )}
    </div>
  );
}
