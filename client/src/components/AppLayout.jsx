import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Brand } from './AuthLayout.jsx';
import BookingFormModal from './BookingFormModal.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import ConnectionBanner from './ConnectionBanner.jsx';
import { SettingsProvider } from '../lib/SettingsContext.jsx';
import { BookingsContext } from '../lib/BookingsContext.jsx';
import { useAuth } from '../lib/AuthContext.jsx';
import { planLabel, shortDate } from './BillingBits.jsx';

// Holds the live editor (and the Yjs library), so it is only downloaded when a booking is first opened.
const BookingDetailModal = lazy(() => import('./BookingDetailModal.jsx'));

const NAV = [
  { to: '/app/calendar', label: 'Calendar', icon: 'M7 2v3M17 2v3M3 9h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z' },
  { to: '/app/bookings', label: 'Bookings', icon: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01' },
];

const BILLING_NAV = { to: '/app/billing', label: 'Billing', icon: 'M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20' };

const SETTINGS_NAV = { to: '/app/settings', label: 'Settings', icon: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6' };

const Icon = ({ d }) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

export default function AppLayout() {
  const { session, signOut, refresh: refreshSession } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const [version, setVersion] = useState(0);
  const [form, setForm] = useState(null);           // null | { booking?, defaults? }
  const detailId = params.get('booking');
  const { user, tenant } = session;
  const canSeeBilling = user.role === 'owner' || user.role === 'admin';
  const navItems = canSeeBilling ? [...NAV, BILLING_NAV, SETTINGS_NAV] : NAV;

  // Keep plan/subscription status current (a webhook may have changed it): on mount, every 30 s, and on focus.
  useEffect(() => {
    refreshSession();
    const tick = () => { if (document.visibilityState === 'visible') refreshSession(); };
    const id = setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [refreshSession]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const openDetail = useCallback((id) => setParams((p) => { p.set('booking', id); return p; }), [setParams]);
  const closeDetail = useCallback(() => setParams((p) => { p.delete('booking'); return p; }), [setParams]);

  const ctx = useMemo(() => ({
    version, refresh, openDetail,
    openCreate: (defaults) => setForm({ defaults }),
  }), [version, refresh, openDetail]);

  const logout = async () => { await signOut(); nav('/login'); };

  const linkClass = ({ isActive }) =>
    `flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium transition-colors ${isActive ? 'bg-white/15 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'}`;

  return (
    <BookingsContext.Provider value={ctx}>
      <SettingsProvider tenantId={tenant.id}>
      <div className="min-h-screen lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
        {/* Desktop sidebar */}
        <aside className="sticky top-0 hidden h-screen flex-col bg-harbor p-5 text-white lg:flex">
          <Brand light />
          <div className="mt-8 rounded-lg bg-white/10 px-3 py-2.5">
            <p className="truncate text-sm font-semibold">{tenant.name}</p>
            <p className="truncate text-xs text-white/60">{tenant.slug}.slotwise.app</p>
            <p className="mt-2">
              {canSeeBilling ? (
                <Link to="/app/billing" className="inline-block rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold hover:bg-white/25">{planLabel(tenant.plan)} plan</Link>
              ) : (
                <span className="inline-block rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">{planLabel(tenant.plan)} plan</span>
              )}
            </p>
          </div>
          <button onClick={() => ctx.openCreate()} className="mt-5 rounded-lg bg-signal px-4 py-2.5 text-[15px] font-semibold text-harbor hover:brightness-95">New booking</button>
          <nav className="mt-6 space-y-1" aria-label="Main">
            {navItems.map((n) => <NavLink key={n.to} to={n.to} className={linkClass}><Icon d={n.icon} />{n.label}</NavLink>)}
          </nav>
          <div className="mt-auto border-t border-white/15 pt-4">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs capitalize text-white/60">{user.role}</p>
            <button onClick={logout} className="mt-3 text-sm font-medium text-white/80 underline underline-offset-4 hover:text-white">Sign out</button>
          </div>
        </aside>

        <div className="min-w-0">
          {/* Mobile top bar */}
          <header className="sticky top-0 z-20 flex items-center justify-between bg-harbor px-4 py-3 text-white lg:hidden">
            <Brand light />
            <div className="flex items-center gap-2">
              <button onClick={() => ctx.openCreate()} className="rounded-lg bg-signal px-3.5 py-2 text-sm font-semibold text-harbor">New</button>
              <details className="relative">
                <summary aria-label="Account" className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-full bg-white/15 text-sm font-semibold marker:content-none">
                  {user.name[0]}
                </summary>
                <div className="absolute right-0 mt-2 w-60 rounded-xl bg-white p-4 text-ink shadow-xl">
                  <p className="truncate font-semibold">{user.name}</p>
                  <p className="truncate text-sm text-ink/60">{tenant.name} · <span className="capitalize">{user.role}</span></p>
                  <button onClick={logout} className="link mt-3 text-sm">Sign out</button>
                </div>
              </details>
            </div>
          </header>

          <ConnectionBanner />
          {canSeeBilling && tenant.subscriptionStatus === 'past_due' && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-danger px-4 py-2.5 text-sm text-white sm:px-8">
              <span><strong>Your last payment failed.</strong> Update your payment method to keep your {planLabel(tenant.plan)} plan.</span>
              <Link to="/app/billing" className="font-semibold underline underline-offset-4">Fix billing</Link>
            </div>
          )}
          {canSeeBilling && tenant.cancelAtPeriodEnd && tenant.subscriptionStatus !== 'past_due' && tenant.currentPeriodEnd && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 bg-signal/30 px-4 py-2.5 text-sm sm:px-8">
              <span>Your {planLabel(tenant.plan)} plan ends on <strong>{shortDate(tenant.currentPeriodEnd)}</strong>.</span>
              <Link to="/app/billing" className="font-semibold underline underline-offset-4">Keep my plan</Link>
            </div>
          )}

          <main className="px-4 pb-28 pt-6 sm:px-8 lg:pb-10 lg:pt-8">
            <ErrorBoundary resetKey={pathname} inline>
              <Suspense fallback={<p className="text-ink/60">Loading…</p>}><Outlet /></Suspense>
            </ErrorBoundary>
          </main>

          {/* Mobile bottom tabs */}
          <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 grid border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
            style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}>
            {navItems.map((n) => (
              <NavLink key={n.to} to={n.to}
                className={({ isActive }) => `flex flex-col items-center gap-1 py-2.5 text-xs font-medium ${isActive ? 'text-harbor' : 'text-ink/50'}`}>
                <Icon d={n.icon} />{n.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </div>

      {detailId && !form && (
        <ErrorBoundary resetKey={detailId} inline>
        <Suspense fallback={null}>
        <BookingDetailModal
          key={detailId} id={detailId} version={version}
          onClose={closeDetail}
          onEdit={(booking) => setForm({ booking })}
          onDeleted={() => { closeDetail(); refresh(); }}
        />
        </Suspense>
        </ErrorBoundary>
      )}
      {form && (
        <BookingFormModal
          booking={form.booking} defaults={form.defaults}
          onClose={() => setForm(null)}
          onSaved={(saved) => { setForm(null); refresh(); if (form.booking) openDetail(saved.id); }}
          onConflict={() => { setForm(null); refresh(); }}
        />
      )}
      </SettingsProvider>
    </BookingsContext.Provider>
  );
}
