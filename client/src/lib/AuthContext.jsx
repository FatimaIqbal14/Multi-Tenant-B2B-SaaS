import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);   // { user, tenant } | null
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.me().then(setSession).catch(() => setSession(null)).finally(() => setLoading(false));
  }, []);

  // api.js fires this on any 401 outside /auth (e.g. the session cookie expired mid-use).
  useEffect(() => {
    const expire = () => setSession(null);
    window.addEventListener('auth:expired', expire);
    return () => window.removeEventListener('auth:expired', expire);
  }, []);

  /** Re-read the session (plan, subscription status) after billing changes, without a loading flash. */
  const refresh = useCallback(() => api.me().then(setSession).catch(() => {}), []);

  const signOut = useCallback(async () => { await api.logout(); setSession(null); }, []);
  const value = useMemo(() => ({ session, setSession, loading, signOut, refresh }), [session, loading, signOut, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
