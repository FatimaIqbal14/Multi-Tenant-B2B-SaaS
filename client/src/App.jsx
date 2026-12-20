import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/AuthContext.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Onboarding from './pages/Onboarding.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import AppLayout from './components/AppLayout.jsx';
import CalendarPage from './pages/CalendarPage.jsx';
import BookingsListPage from './pages/BookingsListPage.jsx';
import BillingPage from './pages/BillingPage.jsx';
import PlansPage from './pages/PlansPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

function Protected({ children }) {
  const { session, loading } = useAuth();
  if (loading) return <p className="p-10 text-ink/60">Loading…</p>;
  return session ? children : <Navigate to="/login" replace />;
}

/** Billing and Settings are for owners and admins; members are sent back to the calendar (the API enforces it too). */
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
  return (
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
      </Route>

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
