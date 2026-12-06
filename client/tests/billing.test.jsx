// Billing UI tests. The API is mocked so we can simulate Stripe webhooks arriving at awkward times.
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import App from '../src/App.jsx';
import { AuthProvider } from '../src/lib/AuthContext.jsx';
import { ToastProvider } from '../src/lib/toast.jsx';

// After each test, any late request from a finished page must NOT reach the real API (a stray 401 would fire the
// app's "session expired" event into the next test), so the network is simply off between tests.
afterEach(() => { globalThis.fetch = () => Promise.reject(new TypeError('network disabled between tests')); });

const PLANS = [
  { id: 'free', name: 'Free', tagline: 'Try it', prices: { month: 0, year: 0 }, features: ['3 team members'] },
  { id: 'pro', name: 'Pro', tagline: 'Grow', popular: true, prices: { month: 2900, year: 29000 }, features: ['15 team members'] },
  { id: 'enterprise', name: 'Enterprise', tagline: 'Scale', prices: { month: 9900, year: 99000 }, features: ['Unlimited'] },
];
const INVOICE = { id: 'in_1', number: 'ABC-0001', status: 'paid', currency: 'usd', total: 2900, description: '1 × Slotwise Pro', createdAt: new Date().toISOString(), hostedInvoiceUrl: 'https://x.test/i', pdfUrl: 'https://x.test/p' };

/** A tiny in-memory API. `world` is mutated by tests to simulate things happening on Stripe's side. */
function mockApi(world) {
  const calls = [];
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const tenant = () => ({
    id: 't1', name: 'Brightside Dental', slug: 'brightside-dental', plan: world.plan(), timezone: 'UTC',
    subscriptionStatus: world.sub()?.status ?? null, cancelAtPeriodEnd: world.sub()?.cancelAtPeriodEnd ?? false, currentPeriodEnd: world.sub()?.currentPeriodEnd ?? null,
  });
  const summary = () => ({
    configured: true, webhooksConfigured: true, canManage: world.user.role === 'owner', plan: world.plan(), hasCustomer: true, subscription: world.sub(),
  });
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const path = url.replace('/api', '');
    const method = opts.method ?? 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ path, method, body, headers: opts.headers ?? {} });
    if (path === '/auth/me') return json({ user: world.user, tenant: tenant() });
    if (path === '/billing' && method === 'GET') return world.user.role === 'member' ? json({ error: { code: 'FORBIDDEN', message: 'no' } }, 403) : json(summary());
    if (path === '/billing/invoices') return json({ data: world.invoices() });
    if (path === '/billing/plans') return json({ plans: PLANS });
    if (path === '/billing/sync') return json(summary());
    if (path === '/billing/checkout') return json({ url: 'https://checkout.stripe.test/c/1' }, 201);
    if (path === '/billing/change-plan') { world.onChange(body); return json(summary()); }
    if (path.startsWith('/bookings')) return json({ data: [], meta: { total: 0, page: 1, limit: 200, totalPages: 1 } });
    return json({ error: { code: 'NOT_FOUND', message: 'nope' } }, 404);
  });
  return calls;
}

const live = (over = {}) => ({ status: 'active', plan: 'pro', interval: 'month', amount: 2900, cancelAtPeriodEnd: false, currentPeriodEnd: '2027-01-05T00:00:00.000Z', ...over });
const owner = { id: 'u1', name: 'Maya Okafor', email: 'owner@brightside.test', role: 'owner' };
const mount = (path) => render(
  <MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>);

test('returning from Checkout: shows "confirming", then reflects the webhook-driven activation', async () => {
  const activeAt = Date.now() + 2500;                         // the webhook "arrives" 2.5 s after the redirect
  const world = {
    user: owner,
    sub: () => (Date.now() > activeAt ? live() : null),
    plan: () => (Date.now() > activeAt ? 'pro' : 'free'),
    invoices: () => (Date.now() > activeAt ? [INVOICE] : []),
  };
  mockApi(world);
  mount('/app/billing?checkout=success&session_id=cs_test_1');

  expect(await screen.findByText(/confirming your payment/i)).toBeTruthy();
  expect(await screen.findByText('You’re on Pro', {}, { timeout: 15000 })).toBeTruthy();       // toast
  await waitFor(() => expect(screen.queryByText(/confirming your payment/i)).toBeNull(), { timeout: 5000 });
  expect(screen.getByRole('heading', { name: 'Pro' })).toBeTruthy();
  expect(screen.getByText('Active')).toBeTruthy();
  expect(screen.getAllByText('$29').length).toBeGreaterThan(0);                                 // invoice amount in history
  expect(screen.getAllByText('Paid').length).toBeGreaterThan(0);
}, 30000);

test('payment-failed state is surfaced everywhere; members never see billing', async () => {
  const world = { user: owner, sub: () => live({ status: 'past_due' }), plan: () => 'pro', invoices: () => [] };
  mockApi(world);
  const { unmount } = mount('/app/calendar');
  expect(await screen.findByText(/your last payment failed/i)).toBeTruthy();
  expect(screen.getAllByRole('link', { name: /billing/i }).length).toBeGreaterThan(0);
  unmount();

  mockApi({ ...world, user: { ...owner, role: 'member' } });
  mount('/app/billing');                                      // direct URL: redirected to the calendar
  await screen.findAllByRole('button', { name: /new booking/i });
  expect(screen.queryByRole('link', { name: /^billing$/i })).toBeNull();
  expect(screen.queryByText(/your last payment failed/i)).toBeNull();
});

test('upgrade: confirm dialog explains proration, sends an idempotency key, then confirms', async () => {
  const user = userEvent.setup();
  let current = live();
  const world = { user: owner, sub: () => current, plan: () => current.plan, invoices: () => [], onChange: (b) => { current = live({ plan: b.plan, interval: b.interval, amount: 9900 }); } };
  const calls = mockApi(world);
  mount('/app/billing/plans');

  expect(await screen.findByRole('heading', { name: 'Choose your plan' })).toBeTruthy();
  expect((await screen.findByRole('button', { name: 'Current plan' })).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Downgrade to Free' })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Upgrade to Enterprise' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(/prorated difference/i)).toBeTruthy();
  await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));

  expect(await screen.findByText('You’re on Enterprise')).toBeTruthy();
  const change = calls.find((c) => c.path === '/billing/change-plan');
  expect(change.body).toEqual({ plan: 'enterprise', interval: 'month' });
  expect(change.headers['Idempotency-Key']).toMatch(/[0-9a-f-]{36}/);
  expect(await screen.findByRole('heading', { name: 'Billing' })).toBeTruthy();                  // navigated back to billing
});

test('free tenant: yearly toggle then Upgrade starts a Stripe Checkout session', async () => {
  const user = userEvent.setup();
  const world = { user: owner, sub: () => null, plan: () => 'free', invoices: () => [] };
  const calls = mockApi(world);
  mount('/app/billing/plans');

  await user.click(await screen.findByRole('button', { name: /yearly/i }));
  expect(screen.getByText('$290')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Upgrade to Pro' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/billing/checkout')).toBe(true));
  expect(calls.find((c) => c.path === '/billing/checkout').body).toEqual({ plan: 'pro', interval: 'year' });
});
