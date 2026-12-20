import { useCallback, useEffect, useState } from 'react';
import { Pill } from './BillingBits.jsx';
import { api } from '../lib/api.js';

const ago = (iso) => {
  if (!iso) return null;
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.round(s / 60)} min ago`;
};
const left = (s) => (s == null ? '' : s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`);

/**
 * Admin-facing cache status: is Redis up, how fast, is THIS organization's entry cached and for how long,
 * and a button that rebuilds the entry from the database. Polls while visible; if the status call itself fails
 * it says so instead of breaking the page.
 */
export default function CachePanel({ refreshKey, onRefresh, disabled }) {
  const [status, setStatus] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try { setStatus(await api.getCacheStatus({ maxAttempts: 1 })); setFailed(false); }
    catch { setFailed(true); }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const id = setInterval(tick, 10000);
    return () => clearInterval(id);
  }, [load]);

  async function refresh() {
    setBusy(true); setNote('');
    try {
      const res = await onRefresh();
      setNote(res.invalidated ? 'Cache entry cleared and rebuilt from the database.' : 'Redis is down, so there was nothing to clear. Settings were read from the database.');
      await load();
    } catch { setNote('Couldn’t refresh just now. Please try again.'); } finally { setBusy(false); }
  }

  const redis = status?.redis;
  const tone = !redis ? 'muted' : redis.state === 'up' ? 'good' : redis.state === 'down' ? 'warn' : 'muted';
  const label = !redis ? '…' : { up: 'Redis connected', down: 'Redis unavailable', disabled: 'Cache not configured' }[redis.state];
  const stats = status?.stats;

  return (
    <section data-testid="cache-panel" aria-labelledby="cache-heading" className="rounded-xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="cache-heading" className="text-lg font-semibold">Cache status</h2>
          <p className="mt-0.5 text-sm text-ink/60">Settings are cached so every page load is fast. Saving always updates the cache immediately.</p>
        </div>
        <Pill tone={tone}>{label}</Pill>
      </div>

      {failed && !status && <p role="status" className="mt-4 rounded-lg bg-mist p-3 text-sm text-ink/70">Cache status isn’t available right now. Your settings still work.</p>}

      {status && (
        <>
          {redis.state !== 'up' && (
            <p role="status" className="mt-4 rounded-lg border border-signal/50 bg-signal/15 p-3 text-sm">
              {redis.state === 'down'
                ? <><strong>Running without the cache.</strong> Redis can’t be reached, so settings load from and save to the database directly. Nothing is lost, and the cache resumes by itself when Redis returns.</>
                : <><strong>No cache configured.</strong> Everything works; settings are read straight from the database.</>}
            </p>
          )}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
            <div><dt className="text-ink/60">Your entry</dt><dd className="font-semibold">{status.tenant.cached ? `Cached · ${left(status.tenant.ttlSeconds)} left` : 'Not cached'}</dd></div>
            <div><dt className="text-ink/60">Response time</dt><dd className="font-semibold">{redis.latencyMs != null ? `${redis.latencyMs} ms` : '—'}</dd></div>
            <div><dt className="text-ink/60">Hit rate</dt><dd className="font-semibold">{stats.hitRate != null ? `${stats.hitRate}%` : '—'}</dd></div>
            <div><dt className="text-ink/60">Cached</dt><dd className="font-semibold">{status.tenant.cachedAt ? ago(status.tenant.cachedAt) : '—'}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-ink/50">
            {stats.hits} hits · {stats.misses} misses · {stats.bypasses} served from the database · {stats.invalidations} invalidations (since the server started)
          </p>
        </>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={refresh} disabled={busy || disabled}
          className="rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold hover:bg-mist disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? 'Refreshing…' : 'Refresh from database'}
        </button>
        {note && <p role="status" className="text-sm text-ink/70">{note}</p>}
      </div>
    </section>
  );
}
