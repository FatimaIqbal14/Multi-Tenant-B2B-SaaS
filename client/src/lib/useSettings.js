import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api.js';
import { useOnline } from './useOnline.js';

const SNAPSHOT_KEY = (tenantId) => `slotwise:settings:${tenantId}`;
const readSnapshot = (tenantId) => {
  try { return JSON.parse(localStorage.getItem(SNAPSHOT_KEY(tenantId)) ?? 'null'); } catch { return null; }
};
const writeSnapshot = (tenantId, value) => {
  try { localStorage.setItem(SNAPSHOT_KEY(tenantId), JSON.stringify(value)); } catch { /* private mode / quota: the snapshot is only a convenience */ }
};

/**
 * Tenant settings for the admin page.
 *
 * Frontend graceful degradation, in layers (each one only matters when the one above it fails):
 *   1. Normal         - the API answers (from Redis or PostgreSQL; `meta` tells us which).
 *   2. Cache down     - the API still answers, from PostgreSQL, and says so (`meta.cache === 'bypass'`). We just show it.
 *   3. API unreachable- we fall back to the last copy we saw in this browser, clearly labelled, and pause editing
 *                       (saving against a copy that may be out of date would invite conflicts). It recovers by itself
 *                       when the browser comes back online or the user presses Retry.
 *
 * `source` is 'server' or 'browser'.
 */
export function useSettings(tenantId) {
  const [state, setState] = useState({ settings: null, version: null, meta: null, source: null, snapshotAt: null, error: null, loading: true, loadedAt: null });
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    try {
      // Two attempts, not four: if the server is truly gone we want the browser copy quickly.
      const res = await api.getSettings({ maxAttempts: 2 });
      const { settings, version, updatedAt, meta } = res;
      writeSnapshot(tenantId, { settings, version, savedAt: new Date().toISOString() });
      if (alive.current) setState({ settings, version, updatedAt, meta, source: 'server', snapshotAt: null, error: null, loading: false, loadedAt: new Date() });
      return res;
    } catch (error) {
      const unreachable = error instanceof ApiError && (error.status === 0 || error.status >= 500);
      const snap = unreachable ? readSnapshot(tenantId) : null;
      if (alive.current) {
        setState((s) => (snap
          ? { settings: snap.settings, version: snap.version, meta: null, source: 'browser', snapshotAt: snap.savedAt, error, loading: false, loadedAt: s.loadedAt }
          : { ...s, error, loading: false }));
      }
      return null;
    }
  }, [tenantId]);

  useEffect(() => { load(); }, [load]);

  // Back online after being served from the browser copy -> go and get the real thing.
  const online = useOnline();
  useEffect(() => { if (online && state.source === 'browser') load({ silent: true }); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Save a partial change. Resolves with the server response; throws ApiError (422 fields, 409 conflict, ...). */
  const save = useCallback(async (changes) => {
    const res = await api.saveSettings({ ...changes, expectedVersion: state.version });
    writeSnapshot(tenantId, { settings: res.settings, version: res.version, savedAt: new Date().toISOString() });
    setState((s) => ({ ...s, settings: res.settings, version: res.version, updatedAt: res.updatedAt, source: 'server', snapshotAt: null, error: null }));
    return res;
  }, [state.version, tenantId]);

  return { ...state, load, save };
}

/** Live Redis health for the admin page. A failing status call is itself a (useful) answer: 'unknown'. */
export function useCacheStatus({ intervalMs = 10000 } = {}) {
  const [status, setStatus] = useState({ redis: 'checking' });
  const refresh = useCallback(async () => {
    try { setStatus(await api.getCacheStatus({ maxAttempts: 1 })); }
    catch { setStatus({ redis: 'unknown' }); }
  }, []);
  useEffect(() => {
    refresh();
    const tick = () => { if (document.visibilityState === 'visible') refresh(); };
    const id = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [refresh, intervalMs]);
  return { status, refresh };
}
