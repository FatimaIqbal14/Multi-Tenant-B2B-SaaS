import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { describeError } from './api.js';

const ToastContext = createContext(null);
export const useToast = () => useContext(ToastContext);

const TONES = {
  success: 'border-harbor-500/30 bg-white text-ink [&_.dot]:bg-harbor-500',
  error: 'border-danger/30 bg-white text-ink [&_.dot]:bg-danger',
  info: 'border-line bg-white text-ink [&_.dot]:bg-signal',
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((toast) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, tone: 'info', ...toast }]);
    setTimeout(() => dismiss(id), toast.action ? 9000 : 5000);
  }, [dismiss]);

  const api = useMemo(() => ({
    success: (title, message) => push({ tone: 'success', title, message }),
    info: (title, message) => push({ tone: 'info', title, message }),
    /** Show an API error; transient failures get a Retry button when `onRetry` is given. */
    fromError: (err, onRetry) => {
      const { title, message } = describeError(err);
      push({ tone: 'error', title, message, action: err.isTransient && onRetry ? { label: 'Retry', run: onRetry } : undefined });
    },
  }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[100] flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:items-end lg:px-6">
        {toasts.map((t) => (
          <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border px-4 py-3 shadow-lg ${TONES[t.tone]}`}>
            <span className="dot mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold">{t.title}</p>
              {t.message && <p className="mt-0.5 text-ink/70">{t.message}</p>}
              {t.action && (
                <button className="mt-2 font-semibold text-harbor-500 underline underline-offset-4"
                  onClick={() => { dismiss(t.id); t.action.run(); }}>{t.action.label}</button>
              )}
            </div>
            <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="-mr-1 px-1 text-lg leading-none text-ink/40 hover:text-ink">×</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
