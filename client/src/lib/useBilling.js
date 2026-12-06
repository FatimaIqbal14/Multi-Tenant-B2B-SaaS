import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

/**
 * Billing summary + invoices, kept fresh so webhook-driven changes (a payment succeeding or failing, a
 * cancellation made in the Stripe portal, an upgrade from another tab) show up without a page reload:
 * it refetches every 15 s while the tab is visible and whenever the tab regains focus.
 */
export function useBilling({ invoices = true } = {}) {
  const [state, setState] = useState({ summary: null, invoices: null, error: null, loading: true, updatedAt: null });

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setState((s) => ({ ...s, loading: true }));
    try {
      const [summary, inv] = await Promise.all([api.getBilling(), invoices ? api.getInvoices() : null]);
      setState({ summary, invoices: inv?.data ?? null, error: null, loading: false, updatedAt: new Date() });
      return summary;
    } catch (error) {
      setState((s) => ({ ...s, error, loading: false }));
      return null;
    }
  }, [invoices]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load({ silent: true }); };
    const id = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [load]);

  return { ...state, load };
}
