import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

/**
 * The cache inspector: Redis status, this tenant's entry (version, time to live) and counters.
 * Refreshes every 10 s while visible. If the inspector itself can't be reached it reports `unavailable`
 * instead of failing: the settings page must keep working whatever happens to the cache.
 */
export function useCacheStatus(refreshKey) {
  const [state, setState] = useState({ status: null, unavailable: false, loading: true, fetchedAt: null });

  const load = useCallback(async () => {
    try {
      const status = await api.getCacheStatus();
      setState({ status, unavailable: false, loading: false, fetchedAt: Date.now() });
    } catch {
      setState((s) => ({ ...s, unavailable: true, loading: false }));
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const id = setInterval(tick, 10000);
    return () => clearInterval(id);
  }, [load]);

  return { ...state, reload: load };
}

/** Seconds left on a TTL measured at `fetchedAt`, ticking every second. */
export function useCountdown(ttlSeconds, fetchedAt) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (ttlSeconds == null) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ttlSeconds, fetchedAt]);
  if (ttlSeconds == null || !fetchedAt) return null;
  return Math.max(0, ttlSeconds - Math.floor((now - fetchedAt) / 1000));
}
