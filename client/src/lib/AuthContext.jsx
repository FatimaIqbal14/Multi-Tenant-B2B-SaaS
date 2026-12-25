import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);   // { user, tenant } | null
  const [loading, setLoading] = useState(true);

  const [bootError, setBootError] = useState(null);

  // "Not signed in" (401) and "the server is broken" are different things: only the first belongs on the login page.
  const boot = useCallback(() => {
    setLoading(true);
    setBootError(null);
    return api.me()
      .then(setSession)
      .catch((error) => { setSession(null); if (error.status === 0 || error.status >= 500) setBootError(error); })
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { boot(); }, [boot]);

  // api.js fires this on any 401 outside /auth (e.g. the session cookie expired mid-use).
  useEffect(() => {
    const expire = () => setSession(null);
    window.addEventListener('auth:expired', expire);
    return () => window.removeEventListener('auth:expired', expire);
  }, []);

  /** Re-read the session (plan, subscription status) after billing changes, without a loading flash. */
  const refresh = useCallback(() => api.me().then(setSession).catch(() => {}), []);

  const signOut = useCallback(async () => { await api.logout(); setSession(null); }, []);
  const value = useMemo(() => ({ session, setSession, loading, bootError, retry: boot, signOut, refresh }), [session, loading, bootError, boot, signOut, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
