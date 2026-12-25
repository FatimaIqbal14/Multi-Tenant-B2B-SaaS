import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

/**
 * The organization's settings, shared by the whole app (the booking form takes its defaults from here).
 * The API answers from Redis when it can and from PostgreSQL when it can't; this layer adds a second fallback:
 * if the API itself can't be reached, the last settings we saw (kept in localStorage) are used and flagged `stale`.
 */
export const SettingsContext = createContext({
  settings: null, cache: null, stale: false, loading: false, error: null, reload: async () => null, apply: () => {},
});
export const useSettings = () => useContext(SettingsContext);

const storageKey = (tenantId) => `slotwise:settings:${tenantId}`;
function readLocal(tenantId) {
  try { return JSON.parse(localStorage.getItem(storageKey(tenantId))); } catch { return null; }
}
function writeLocal(tenantId, settings) {
  try { localStorage.setItem(storageKey(tenantId), JSON.stringify({ settings, savedAt: Date.now() })); } catch { /* storage unavailable: fine */ }
}

export function SettingsProvider({ tenantId, children }) {
  const [state, setState] = useState(() => {
    const local = readLocal(tenantId);
    return { settings: local?.settings ?? null, cache: null, stale: Boolean(local), loading: true, error: null };
  });

  const reload = useCallback(async () => {
    try {
      const res = await api.getSettings({ maxAttempts: 2 });                 // fail over to the local copy quickly
      writeLocal(tenantId, res.settings);
      setState({ settings: res.settings, cache: res.cache, stale: false, loading: false, error: null });
      return res;
    } catch (error) {
      setState((s) => ({ ...s, loading: false, error, stale: Boolean(s.settings) }));
      return null;
    }
  }, [tenantId]);

  useEffect(() => { reload(); }, [reload]);

  // Pick up changes made elsewhere (another admin, another tab): every 30 s while visible and when the tab regains focus.
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') reload(); };
    const id = setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [reload]);

  /** After a successful save: use the server's answer immediately instead of waiting for the next poll. */
  const apply = useCallback((settings, cache) => {
    writeLocal(tenantId, settings);
    setState((s) => ({ ...s, settings, cache: cache ?? s.cache, stale: false, error: null }));
  }, [tenantId]);

  const value = useMemo(() => ({ ...state, reload, apply }), [state, reload, apply]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
