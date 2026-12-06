import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pill, INVOICE_STATUS, planLabel, shortDate, subscriptionPill } from '../components/BillingBits.jsx';
import { EmptyState, ErrorState, ListSkeleton } from '../components/States.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { money } from '../lib/money.js';
import { useBilling } from '../lib/useBilling.js';
import { useToast } from '../lib/toast.jsx';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isLive = (s) => s && ['active', 'trialing', 'past_due'].includes(s.status);

export default function BillingPage() {
  const toast = useToast();
  const { refresh: refreshSession } = useAuth();
  const { summary, invoices, error, updatedAt, load } = useBilling();
  const [params, setParams] = useSearchParams();
  const [finalizing, setFinalizing] = useState(params.get('checkout') === 'success');
  const [busy, setBusy] = useState('');

  const clearParams = () => setParams({}, { replace: true });

  // 1) Webhook-driven changes: whenever the plan/status we show changes underneath us, say so and refresh the sidebar.
  const lastSeen = useRef(null);
  useEffect(() => {
    if (!summary) return;
    const key = [summary.plan, summary.subscription?.status, summary.subscription?.cancelAtPeriodEnd, summary.subscription?.interval].join('|');
    if (lastSeen.current !== null && lastSeen.current !== key && !finalizing) {
      toast.info('Billing updated', `Your plan is now ${planLabel(summary.plan)}.`);
    }
    if (lastSeen.current !== key) refreshSession();
    lastSeen.current = key;
  }, [summary, finalizing]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2) Returning from Stripe Checkout: the webhook usually lands within seconds. Poll for it, and if it
  //    hasn't arrived (e.g. no Stripe CLI running locally) ask the server to pull the state from Stripe.
  useEffect(() => {
    if (!finalizing) return undefined;
    let cancelled = false;
    (async () => {
      const started = Date.now();
      let synced = false;
      while (!cancelled && Date.now() - started < 40000) {
        const s = await load({ silent: true });
        if (s && isLive(s.subscription) && s.plan !== 'free') {
          toast.success(`You’re on ${planLabel(s.plan)}`, 'Thanks! Your subscription is active.');
          break;
        }
        if (!synced && s?.configured && Date.now() - started > 6000) {
          synced = true;
          await api.syncBilling().catch(() => {});
        }
        await sleep(2000);
      }
      if (!cancelled) {
        setFinalizing(false);
        clearParams();
      }
    })();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 3) Returning from the Stripe customer portal (card updated, plan cancelled there...).
  useEffect(() => {
    if (params.get('portal') !== 'return') return;
    api.syncBilling().catch(() => {}).then(() => load({ silent: true })).finally(clearParams);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(name, fn) {
    setBusy(name);
    try { await fn(); } catch (e) { toast.fromError(e, () => run(name, fn)); } finally { setBusy(''); }
  }
  const openPortal = () => run('portal', async () => { window.location.href = (await api.openPortal()).url; });
  const resume = () => run('resume', async () => {
    await api.resumePlan();
    await load({ silent: true });
    toast.success('Subscription resumed', 'Your plan will renew as normal.');
  });
  const refresh = () => run('refresh', async () => { await api.syncBilling(); await load({ silent: true }); });

  if (error && !summary) return <div className="mx-auto max-w-3xl"><ErrorState error={error} onRetry={load} /></div>;
  if (!summary) return <div className="mx-auto max-w-3xl"><ListSkeleton rows={3} /></div>;

  const sub = summary.subscription;
  const pill = subscriptionPill(sub);
  const live = isLive(sub);
  const canManage = summary.canManage;
  const pastDue = sub?.status === 'past_due';

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Billing</h1>
        <div className="flex items-center gap-3 text-xs text-ink/60">
          {updatedAt && <span>Updated {updatedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
          {summary.configured && (
            <button onClick={refresh} disabled={busy === 'refresh'} className="link text-xs">{busy === 'refresh' ? 'Refreshing…' : 'Refresh from Stripe'}</button>
          )}
        </div>
      </div>

      {!summary.configured && (
        <div role="alert" className="mb-5 rounded-xl border border-signal/50 bg-signal/15 p-4 text-sm">
          <p className="font-semibold">Stripe isn’t configured on this server</p>
          <p className="mt-1 text-ink/70">Add <code className="rounded bg-white/70 px-1">STRIPE_SECRET_KEY</code> to <code className="rounded bg-white/70 px-1">.env</code>, run <code className="rounded bg-white/70 px-1">npm run stripe:setup</code>, and restart the API. See the README.</p>
        </div>
      )}
      {summary.configured && !summary.webhooksConfigured && (
        <p className="mb-5 rounded-xl border border-line bg-white p-4 text-sm text-ink/70">
          Webhooks aren’t configured (<code>STRIPE_WEBHOOK_SECRET</code>), so changes made inside Stripe reach this page only when you press
          “Refresh from Stripe”. Payments started here sync automatically.
        </p>
      )}

      {finalizing && (
        <div role="status" className="mb-5 flex items-center gap-3 rounded-xl border border-harbor-500/30 bg-harbor/5 p-4 text-sm">
          <span className="h-4 w-4 shrink-0 rounded-full border-2 border-harbor-500 border-t-transparent motion-safe:animate-spin" aria-hidden="true" />
          <p><span className="font-semibold">Confirming your payment with Stripe…</span> this usually takes a few seconds. You can keep using Slotwise.</p>
        </div>
      )}

      {pastDue && (
        <div role="alert" className="mb-5 rounded-xl border border-danger/30 bg-danger/5 p-4 text-sm">
          <p className="font-semibold text-danger">Your last payment failed</p>
          <p className="mt-1 text-ink/70">Stripe will retry the card automatically. Update your payment method to keep your {planLabel(sub.plan)} plan.</p>
          {canManage && <button onClick={openPortal} disabled={busy === 'portal'} className="btn mt-3 !w-auto">Update payment method</button>}
        </div>
      )}

      {/* Current plan */}
      <section className="rounded-xl border border-line bg-white p-5 sm:p-6" aria-labelledby="plan-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-ink/60">Current plan</p>
            <h2 id="plan-heading" className="text-2xl font-semibold">{planLabel(summary.plan)}</h2>
          </div>
          <Pill tone={pill.tone}>{pill.label}</Pill>
        </div>

        <p className="mt-3 text-[15px] text-ink/70">
          {live && sub.amount != null && <>{money(sub.amount)} / {sub.interval}. </>}
          {live && sub.cancelAtPeriodEnd && <>Your plan ends on <strong>{shortDate(sub.currentPeriodEnd)}</strong>, then you move to Free.</>}
          {live && !sub.cancelAtPeriodEnd && sub.currentPeriodEnd && <>Renews on <strong>{shortDate(sub.currentPeriodEnd)}</strong>.</>}
          {!live && summary.plan === 'free' && <>You’re on the Free plan. Upgrade any time; there’s no contract.</>}
        </p>

        <div className="mt-5 flex flex-wrap gap-3">
          <Link to="/app/billing/plans" className="btn !w-auto">{live ? 'Change plan' : 'See plans and upgrade'}</Link>
          {canManage && live && sub.cancelAtPeriodEnd && (
            <button onClick={resume} disabled={busy === 'resume'} className="rounded-lg border border-line bg-white px-4 py-3 text-[15px] font-semibold hover:bg-mist">
              {busy === 'resume' ? 'Resuming…' : 'Keep my plan'}
            </button>
          )}
          {canManage && summary.hasCustomer && (
            <button onClick={openPortal} disabled={busy === 'portal'} className="rounded-lg border border-line bg-white px-4 py-3 text-[15px] font-semibold hover:bg-mist">
              {busy === 'portal' ? 'Opening…' : 'Payment method & invoices'}
            </button>
          )}
        </div>
        {!canManage && <p className="mt-4 rounded-lg bg-mist p-3 text-sm text-ink/70">Only the organization owner can change the plan or payment method.</p>}
      </section>

      {/* Invoice history */}
      <section className="mt-8" aria-labelledby="invoices-heading">
        <h2 id="invoices-heading" className="mb-3 text-lg font-semibold">Billing history</h2>
        {!invoices ? <ListSkeleton rows={3} /> : invoices.length === 0 ? (
          <EmptyState title="No invoices yet" message="Invoices appear here after your first payment." />
        ) : (
          <div className="overflow-hidden rounded-xl border border-line bg-white">
            <table className="hidden w-full text-left text-[15px] sm:table">
              <thead className="bg-mist text-xs text-ink/60">
                <tr><th className="px-4 py-2.5 font-semibold">Date</th><th className="px-4 py-2.5 font-semibold">Description</th><th className="px-4 py-2.5 font-semibold">Amount</th><th className="px-4 py-2.5 font-semibold">Status</th><th className="px-4 py-2.5"><span className="sr-only">Links</span></th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="whitespace-nowrap px-4 py-3">{shortDate(i.createdAt)}</td>
                    <td className="px-4 py-3"><span className="block max-w-[260px] truncate">{i.description ?? 'Subscription'}</span>{i.number && <span className="text-xs text-ink/50">{i.number}</span>}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium">{money(i.total, i.currency)}</td>
                    <td className="px-4 py-3"><Pill tone={(INVOICE_STATUS[i.status] ?? INVOICE_STATUS.void).tone}>{(INVOICE_STATUS[i.status] ?? { label: i.status }).label}</Pill></td>
                    <td className="whitespace-nowrap px-4 py-3 text-right"><InvoiceLinks invoice={i} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line sm:hidden">
              {invoices.map((i) => (
                <li key={i.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="truncate font-medium">{i.description ?? 'Subscription'}</p><p className="text-sm text-ink/60">{shortDate(i.createdAt)}</p></div>
                    <div className="text-right"><p className="font-semibold">{money(i.total, i.currency)}</p><Pill tone={(INVOICE_STATUS[i.status] ?? INVOICE_STATUS.void).tone}>{(INVOICE_STATUS[i.status] ?? { label: i.status }).label}</Pill></div>
                  </div>
                  <div className="mt-2"><InvoiceLinks invoice={i} /></div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

function InvoiceLinks({ invoice }) {
  return (
    <span className="inline-flex gap-4 text-sm">
      {invoice.hostedInvoiceUrl && <a className="link" href={invoice.hostedInvoiceUrl} target="_blank" rel="noreferrer">View</a>}
      {invoice.pdfUrl && <a className="link" href={invoice.pdfUrl} target="_blank" rel="noreferrer">PDF</a>}
    </span>
  );
}
