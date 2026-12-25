// Settings page UI: save states, cache status indicators and graceful degradation. The API is mocked so every cache
// situation (hit, miss, Redis down, inspector failing, conflict, API unreachable) can be scripted precisely.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App.jsx';
import BookingFormModal from '../src/components/BookingFormModal.jsx';
import { AuthProvider } from '../src/lib/AuthContext.jsx';
import { SettingsContext } from '../src/lib/SettingsContext.jsx';
import { ToastProvider } from '../src/lib/toast.jsx';
import { addMinutes, toForm, toPatch } from '../src/lib/settingsSchema.js';

beforeEach(() => localStorage.clear());
afterEach(() => { globalThis.fetch = () => Promise.reject(new TypeError('network disabled between tests')); });

const SETTINGS = (over = {}) => ({
  version: 3, general: { name: 'Brightside Dental', timezone: 'America/New_York' },
  booking: { defaultDurationMinutes: 45, minNoticeHours: 0, maxDaysAhead: 180, businessHours: { start: '08:00', end: '18:00' } },
  updatedAt: '2026-12-10T10:00:00.000Z', updatedBy: 'Maya Okafor', ...over,
});
const READ = (source = 'cache') => ({ source, hit: source === 'cache', cachedAt: null, ttlSeconds: 250 });
const STATUS = (over = {}) => ({
  redis: { status: 'up', target: 'localhost:6379', lastError: null }, key: 'slotwise:v1:tenant:t1:settings', ttlSecondsConfigured: 300,
  entry: { version: 3, cachedAt: '2026-12-10T10:00:00.000Z', ttlSeconds: 242 },
  metrics: { hits: 7, misses: 2, fallbacks: 0, invalidations: 1 }, pendingInvalidations: 0, ...over,
});
const owner = { id: 'u1', name: 'Maya Okafor', email: 'owner@brightside.test', role: 'owner' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** `world` holds handlers the test can swap to simulate what the server and Redis are doing. */
function mockApi(world) {
  const calls = [];
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const path = url.replace('/api', '');
    const method = opts.method ?? 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ path, method, body });
    if (path === '/auth/me') return json({ user: world.user ?? owner, tenant: { id: 't1', name: 'Brightside Dental', slug: 'brightside-dental', plan: 'free', timezone: 'UTC', subscriptionStatus: null, cancelAtPeriodEnd: false, currentPeriodEnd: null } });
    if (path === '/settings' && method === 'GET') return world.getSettings(json);
    if (path === '/settings' && method === 'PATCH') return world.patch(body, json);
    if (path === '/settings/cache' && method === 'GET') return world.cacheStatus(json);
    if (path === '/settings/cache' && method === 'DELETE') return world.purge(json);
    if (path.startsWith('/bookings')) return json({ data: [], meta: { total: 0, page: 1, limit: 200, totalPages: 1 } });
    return json({ error: { code: 'NOT_FOUND', message: 'nope' } }, 404);
  });
  return calls;
}
const healthy = (over = {}) => ({
  getSettings: (json) => json({ settings: SETTINGS(), cache: READ('cache') }),
  cacheStatus: (json) => json(STATUS()),
  patch: (body, json) => json({ settings: SETTINGS({ version: body.expectedVersion + 1, updatedBy: 'Maya Okafor' }), cache: { refreshed: true, invalidationQueued: false, redis: 'up' } }),
  purge: (json) => json({ purged: true, redis: 'up', queued: false }),
  ...over,
});
const mount = (path = '/app/settings') => render(
  <MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>);
const indicator = () => within(screen.getByTestId('save-indicator'));
const field = (label) => screen.getByLabelText(label);
const change = (label, value) => fireEvent.change(field(label), { target: { value } });

test('shows the settings, where they came from (cache HIT), the Redis connection and the cached entry', async () => {
  mockApi(healthy());
  mount();
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
  await waitFor(() => expect(field('Organization name').value).toBe('Brightside Dental'));
  expect(field('Default booking length (minutes)').value).toBe('45');
  expect(field('Opens').value).toBe('08:00');
  expect(field('Time zone').value).toBe('America/New_York');

  await waitFor(() => expect(screen.getByTestId('cache-source').textContent).toMatch(/Served from cache/));
  expect(await screen.findByText('Redis connected')).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('cache-entry').textContent).toMatch(/v3 · expires in 4:\d\d/));
  const metrics = screen.getByTestId('cache-metrics').textContent;
  expect(metrics).toContain('Hits'); expect(metrics).toContain('7');
  expect(indicator().getByText('All changes saved')).toBeTruthy();
  expect(screen.queryByTestId('degraded-banner')).toBeNull();
});

test('save states: Unsaved changes -> Saving… -> Saved (cache refreshed); the request carries the version and every field', async () => {
  const user = userEvent.setup();
  const calls = mockApi(healthy({
    patch: async (body, json) => { await sleep(250); return json({ settings: SETTINGS({ version: 4, booking: { ...SETTINGS().booking, defaultDurationMinutes: 30 } }), cache: { refreshed: true, invalidationQueued: false, redis: 'up' } }); },
  }));
  mount();
  await waitFor(() => expect(field('Default booking length (minutes)').value).toBe('45'));
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();            // nothing to save yet

  change('Default booking length (minutes)', '30');
  await waitFor(() => expect(indicator().getByText('Unsaved changes')).toBeTruthy());
  await user.click(screen.getByRole('button', { name: 'Save changes' }));

  await waitFor(() => expect(indicator().getByText('Saving…')).toBeTruthy());
  await waitFor(() => expect(indicator().getByText('Saved')).toBeTruthy());
  expect(indicator().getByText('Database updated and cache refreshed')).toBeTruthy();
  expect(screen.getByTestId('cache-write').textContent).toMatch(/refreshed the cache straight away/);
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();            // clean again
  expect(field('Default booking length (minutes)').value).toBe('30');

  const sent = calls.find((c) => c.method === 'PATCH').body;
  expect(sent).toEqual(toPatch({ name: 'Brightside Dental', timezone: 'America/New_York', defaultDurationMinutes: 30, minNoticeHours: 0, maxDaysAhead: 180, hoursStart: '08:00', hoursEnd: '18:00' }, 3));
  expect(sent.expectedVersion).toBe(3);
});

test('client-side validation: bad values are explained and nothing is sent', async () => {
  const user = userEvent.setup();
  const calls = mockApi(healthy());
  mount();
  await waitFor(() => expect(field('Opens').value).toBe('08:00'));
  change('Closes', '07:00');
  change('Default booking length (minutes)', '2');
  change('Minimum notice (hours)', 'abc');
  await user.click(await screen.findByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText('Closing time must be after opening time')).toBeTruthy();
  expect(screen.getByText('At least 5')).toBeTruthy();
  expect(screen.getByText('Enter a whole number')).toBeTruthy();
  expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
});

test('REDIS DOWN: an amber banner explains it, the page stays fully usable, and a save reports the cache is offline', async () => {
  const user = userEvent.setup();
  mockApi(healthy({
    getSettings: (json) => json({ settings: SETTINGS(), cache: READ('database-fallback') }),
    cacheStatus: (json) => json(STATUS({ redis: { status: 'down', target: 'localhost:6379', lastError: 'ECONNREFUSED' }, entry: null, pendingInvalidations: 1 })),
    patch: (body, json) => json({ settings: SETTINGS({ version: 4 }), cache: { refreshed: false, invalidationQueued: true, redis: 'down' } }),
  }));
  mount();
  expect(await screen.findByTestId('degraded-banner')).toBeTruthy();
  expect(screen.getByTestId('degraded-banner').textContent).toMatch(/everything still works/);
  expect(await screen.findByText('Redis unreachable')).toBeTruthy();
  expect(screen.getByTestId('cache-source').textContent).toMatch(/Cache offline: read from database/);
  expect(await screen.findByText(/1 cache entry waiting to be cleared/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Reload from database' }).disabled).toBe(true);   // nothing to clear while it's down

  await waitFor(() => expect(field('Organization name').value).toBe('Brightside Dental'));   // still fully usable
  change('Organization name', 'Brightside Dental Group');
  await user.click(await screen.findByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(indicator().getByText('Saved')).toBeTruthy());
  expect(indicator().getByText(/cache is offline and will catch up/)).toBeTruthy();
  expect(screen.getByTestId('cache-write').textContent).toMatch(/old cached copy will be removed the moment Redis is back/);
});

test('if the cache inspector itself fails, the page still works and says "Status unavailable"', async () => {
  mockApi(healthy({ cacheStatus: (json) => json({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }, 500) }));
  mount();
  expect(await screen.findByText('Status unavailable', {}, { timeout: 8000 })).toBeTruthy();
  expect(field('Organization name').value).toBe('Brightside Dental');
  expect(screen.getByTestId('cache-source').textContent).toMatch(/Served from cache/);
}, 15000);

test('someone else saved first (409): the form says it is out of date and offers the latest settings without losing the page', async () => {
  const user = userEvent.setup();
  let latest = SETTINGS();
  mockApi(healthy({
    getSettings: (json) => json({ settings: latest, cache: READ('cache') }),
    patch: (_b, json) => { latest = SETTINGS({ version: 4, general: { name: 'Renamed By Priya', timezone: 'America/New_York' }, updatedBy: 'Priya Nair' }); return json({ error: { code: 'EDIT_CONFLICT', message: 'Someone else changed these settings while you were editing. Your changes were not saved.', requestId: 'r1' } }, 409); },
  }));
  mount();
  await waitFor(() => expect(field('Organization name').value).toBe('Brightside Dental'));
  change('Default booking length (minutes)', '20');
  await user.click(await screen.findByRole('button', { name: 'Save changes' }));

  await waitFor(() => expect(indicator().getByText('Out of date')).toBeTruthy());
  expect(screen.getByText(/Someone else changed these settings/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Load the latest settings' }));
  await waitFor(() => expect(field('Organization name').value).toBe('Renamed By Priya'));
  expect(indicator().getByText('All changes saved')).toBeTruthy();
});

test('API unreachable: the last saved copy from this device is used and clearly flagged', async () => {
  localStorage.setItem('slotwise:settings:t1', JSON.stringify({ settings: SETTINGS({ general: { name: 'Last Known Co', timezone: 'UTC' } }), savedAt: 1 }));
  mockApi(healthy({
    getSettings: () => { throw new TypeError('network'); },
    cacheStatus: () => { throw new TypeError('network'); },
  }));
  mount();
  expect(await screen.findByTestId('stale-banner')).toBeTruthy();
  expect(screen.getByTestId('stale-banner').textContent).toMatch(/Showing your last saved copy/);
  expect(field('Organization name').value).toBe('Last Known Co');
});

test('"Reload from database" clears the cache entry; the next read comes from the database and refills it', async () => {
  const user = userEvent.setup();
  let purged = false;
  const calls = mockApi(healthy({
    getSettings: (json) => json({ settings: SETTINGS(), cache: READ(purged ? 'database' : 'cache') }),
    purge: (json) => { purged = true; return json({ purged: true, redis: 'up', queued: false }); },
  }));
  mount();
  await waitFor(() => expect(screen.getByTestId('cache-source').textContent).toMatch(/Served from cache/));
  await user.click(await screen.findByRole('button', { name: 'Reload from database' }));
  await waitFor(() => expect(screen.getByTestId('cache-source').textContent).toMatch(/Read from database, now cached/));
  expect(await screen.findByText('Cache cleared')).toBeTruthy();
  expect(calls.some((c) => c.method === 'DELETE' && c.path === '/settings/cache')).toBe(true);
});

test('members cannot see or open Settings', async () => {
  mockApi(healthy({ user: { ...owner, role: 'member' } }));
  mount('/app/settings');                                                                   // typed URL: redirected to the calendar
  await screen.findAllByRole('button', { name: /new booking/i });
  expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull();
  expect(screen.queryByRole('link', { name: /^settings$/i })).toBeNull();
});

test('the new-booking form takes its defaults from the organization settings', async () => {
  const wrap = (settings) => render(
    <ToastProvider><SettingsContext.Provider value={{ settings }}><BookingFormModal onClose={() => {}} onSaved={() => {}} /></SettingsContext.Provider></ToastProvider>);
  const first = wrap(SETTINGS({ booking: { ...SETTINGS().booking, defaultDurationMinutes: 45, businessHours: { start: '08:00', end: '18:00' } } }));
  expect(screen.getByLabelText('Starts').value).toBe('08:00');
  expect(screen.getByLabelText('Ends').value).toBe('08:45');
  first.unmount();
  wrap(SETTINGS({ booking: { ...SETTINGS().booking, defaultDurationMinutes: 30, businessHours: { start: '08:30', end: '17:30' } } }));
  expect(screen.getByLabelText('Starts').value).toBe('08:30');
  expect(screen.getByLabelText('Ends').value).toBe('09:00');
});

test('helpers: form <-> settings mapping and time arithmetic', () => {
  expect(addMinutes('08:00', 45)).toBe('08:45');
  expect(addMinutes('23:30', 120)).toBe('23:59');                                           // never spills past midnight
  expect(toForm(SETTINGS())).toMatchObject({ name: 'Brightside Dental', defaultDurationMinutes: '45', hoursStart: '08:00', hoursEnd: '18:00' });
});
