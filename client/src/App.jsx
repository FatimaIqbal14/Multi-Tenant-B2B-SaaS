import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/AuthContext.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import ServerErrorPage from './pages/ServerErrorPage.jsx';
import Login from './pages/Login.jsx';

// Everything except the sign-in page is downloaded when first needed (smaller first load).
const Register = lazy(() => import('./pages/Register.jsx'));
const Onboarding = lazy(() => import('./pages/Onboarding.jsx'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword.jsx'));
const ResetPassword = lazy(() => import('./pages/ResetPassword.jsx'));
const AppLayout = lazy(() => import('./components/AppLayout.jsx'));
const CalendarPage = lazy(() => import('./pages/CalendarPage.jsx'));
const BookingsListPage = lazy(() => import('./pages/BookingsListPage.jsx'));
const BillingPage = lazy(() => import('./pages/BillingPage.jsx'));
const PlansPage = lazy(() => import('./pages/PlansPage.jsx'));
const SettingsPage = lazy(() => import('./pages/SettingsPage.jsx'));

const TITLES = {
  '/login': 'Sign in', '/register': 'Join your team', '/onboarding': 'Create an organization',
  '/forgot-password': 'Forgot password', '/reset-password': 'Reset password', '/app/calendar': 'Calendar',
  '/app/bookings': 'Bookings', '/app/billing': 'Billing', '/app/billing/plans': 'Plans', '/app/settings': 'Settings',
};

function Protected({ children }) {
  const { session, loading } = useAuth();
  if (loading) return <p className="p-10 text-ink/60">Loading…</p>;
  return session ? children : <Navigate to="/login" replace />;
}

/** Billing is for owners and admins; members are sent back to the calendar (the API enforces it too). */
function RoleGate({ roles }) {
  const { session } = useAuth();
  return roles.includes(session.user.role) ? <Outlet /> : <Navigate to="/app/calendar" replace />;
}

function GuestOnly({ children }) {
  const { session, loading } = useAuth();
  if (loading) return null;
  return session ? <Navigate to="/app" replace /> : children;
}

export default function App() {
  const { pathname } = useLocation();
  const { bootError, retry } = useAuth();
  useEffect(() => { document.title = TITLES[pathname] ? `${TITLES[pathname]} · Slotwise` : 'Slotwise'; }, [pathname]);

  if (bootError) return <ServerErrorPage onRetry={retry} reference={bootError.requestId?.slice(0, 8)} />;

  return (
    <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={<p className="p-10 text-ink/60">Loading…</p>}>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
          <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
          <Route path="/onboarding" element={<GuestOnly><Onboarding /></GuestOnly>} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />

          <Route path="/app" element={<Protected><AppLayout /></Protected>}>
            <Route index element={<Navigate to="calendar" replace />} />
            <Route path="calendar" element={<CalendarPage />} />
            <Route path="bookings" element={<BookingsListPage />} />
            <Route element={<RoleGate roles={['owner', 'admin']} />}>
              <Route path="billing" element={<BillingPage />} />
              <Route path="billing/plans" element={<PlansPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
            <Route path="*" element={<NotFoundPage inline />} />
          </Route>

          <Route path="/500" element={<ServerErrorPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
