// Settings page UI tests. The API is mocked so we can script cache hits/misses, a Redis outage, conflicts and a dead server.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '../src/App.jsx';
import { AuthProvider } from '../src/lib/AuthContext.jsx';
import { ToastProvider } from '../src/lib/toast.jsx';
import { changedSettings, settingsToForm, toSettingsPayload } from '../src/lib/validation.js';

afterEach(() => { globalThis.fetch = () => Promise.reject(new TypeError('network disabled between tests')); localStorage.clear(); });
beforeEach(() => localStorage.clear());

const DEFAULTS = {
  timezone: 'UTC', defaultDurationMinutes: 30, bufferMinutes: 0, minNoticeHours: 1, maxAdvanceDays: 90,
  businessHoursStart: '09:00', businessHoursEnd: '17:00', allowOnlineBooking: true, brandColor: '#0E3B43', confirmationMessage: '',
};
const owner = { id: 'u1', name: 'Maya Okafor', email: 'owner@x.test', role: 'owner' };
const member = { id: 'u2', name: 'Priya Nair', email: 'm@x.test', role: 'member' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** A tiny in-memory server. Tests flip `world.*` to simulate Redis going away, another admin saving, or the whole API dying. */
function mockApi(world) {
  const calls = [];
  globalThis.fetch = vi.fn(async (url, opts = {}) => {
    const path = url.replace('/api', '');
    const method = opts.method ?? 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ path, method, body });
    if (world.dead) throw new TypeError('Failed to fetch');
    if (path === '/auth/me') return json({ user: world.user, tenant: { id: 't1', name: 'Brightside Dental', slug: 'brightside', plan: 'pro', timezone: 'UTC' } });
    if (path === '/settings' && method === 'GET') {
      const cache = world.redis === 'up' ? (world.cached ? 'hit' : 'miss') : 'bypass';
      const meta = { source: cache === 'hit' ? 'cache' : 'database', cache, ttlSeconds: 300, ...(cache === 'hit' && { cachedAt: new Date().toISOString(), expiresInSeconds: 245 }) };
      if (world.redis === 'up') world.cached = true;
      return json({ settings: world.settings, version: world.version, updatedAt: new Date().toISOString(), meta });
    }
    if (path === '/settings' && method === 'PATCH') {
      if (world.rejectWith) return json({ error: { code: 'VALIDATION_ERROR', message: 'Please fix the highlighted fields.', fields: world.rejectWith } }, 422);
      if (body.expectedVersion !== world.version) return json({ error: { code: 'EDIT_CONFLICT', message: 'Someone else changed these settings while you were editing. Your changes were not saved.' } }, 409);
      const { expectedVersion, ...changes } = body;
      world.settings = { ...world.settings, ...changes }; world.version += 1; world.cached = false;
      return json({ settings: world.settings, version: world.version, updatedAt: new Date().toISOString(), meta: { cache: world.redis === 'up' ? 'invalidated' : 'invalidation-deferred', ttlSeconds: 300 } });
    }
    if (path === '/settings/cache-status') return json({ redis: world.redis, degraded: world.redis === 'down', entryCached: world.redis === 'up' ? world.cached : null, expiresInSeconds: world.cached ? 245 : null, ttlSeconds: 300, stats: { hits: 3, misses: 1, errors: 0, fallbacks: 0 } });
    if (path === '/settings/cache/purge') { world.cached = false; return json({ purged: true, redis: world.redis }); }
    if (path.startsWith('/bookings')) return json({ data: [], meta: { total: 0, page: 1, limit: 200, totalPages: 1 } });
    return json({ error: { code: 'NOT_FOUND', message: 'nope' } }, 404);
  });
  return calls;
}
const newWorld = (over = {}) => ({ user: owner, redis: 'up', cached: false, version: 4, settings: { ...DEFAULTS }, ...over });
const mount = (path = '/app/settings') => render(
  <MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>);
const save = () => screen.getByRole('button', { name: /save changes/i });

test('loads settings and shows where they came from and whether the cache is healthy', async () => {
  const world = newWorld({ cached: true });
  mockApi(world); mount();
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
  expect((await screen.findByTestId('source-badge')).textContent).toMatch(/Loaded from cache · refreshes in 4m 05s/);
  await waitFor(() => expect(screen.getByTestId('cache-status').textContent).toBe('Cache online'));
  expect(screen.getByLabelText('Default duration').value).toBe('30');
  expect(screen.getByTestId('save-state').textContent).toMatch(/All changes saved/);
  expect(save().disabled).toBe(true);
});

test('save states: unsaved -> invalid -> saving -> saved + cache refreshed; only changed fields are sent, with the version', async () => {
  const user = userEvent.setup();
  const world = newWorld();
  const calls = mockApi(world); mount();
  const duration = await screen.findByLabelText('Default duration');

  await user.clear(duration); await user.type(duration, '45');
  expect(screen.getByTestId('save-state').textContent).toBe('Unsaved changes');
  expect(save().disabled).toBe(false);

  await user.clear(duration); await user.type(duration, '2');                 // below the 5-minute minimum
  await user.tab();
  expect(await screen.findByText('At least 5 minutes')).toBeTruthy();
  expect(screen.getByTestId('save-state').textContent).toMatch(/Fix the highlighted fields/);

  await user.clear(duration); await user.type(duration, '45');
  await user.click(save());
  await waitFor(() => expect(screen.getByTestId('save-state').textContent).toMatch(/Saved at .* · Cache refreshed/));
  const patch = calls.find((c) => c.method === 'PATCH');
  expect(patch.body).toEqual({ defaultDurationMinutes: 45, expectedVersion: 4 });     // partial + optimistic lock
  expect(save().disabled).toBe(true);                                                 // clean again
  await waitFor(() => expect(screen.getByTestId('entry-state').textContent).toBe('Not cached right now'));   // the save cleared the entry
  expect(world.settings.defaultDurationMinutes).toBe(45);
});

test('server-side field errors (422) are shown on the fields and the edits are kept', async () => {
  const user = userEvent.setup();
  const world = newWorld({ rejectWith: { timezone: 'Unknown time zone (use a name like Europe/London)' } });
  mockApi(world); mount();
  await user.type(await screen.findByLabelText('Booking confirmation message'), 'See you soon');
  await user.click(save());
  expect(await screen.findByText(/Unknown time zone/)).toBeTruthy();
  expect(screen.getByTestId('save-state').textContent).toMatch(/Some values were rejected/);
  expect(screen.getByLabelText('Booking confirmation message').value).toBe('See you soon');
});

test('edit conflict: their version is loaded, YOUR edits stay in the form, and saving again works', async () => {
  const user = userEvent.setup();
  const world = newWorld();
  const calls = mockApi(world); mount();
  const buffer = await screen.findByLabelText('Buffer between bookings');
  await user.clear(buffer); await user.type(buffer, '15');

  world.settings = { ...world.settings, maxAdvanceDays: 30 }; world.version = 5;    // another admin saves first
  await user.click(save());

  expect(await screen.findByText('Someone else saved first')).toBeTruthy();
  expect(screen.getByTestId('save-state').textContent).toMatch(/someone else changed/i);
  expect(screen.getByLabelText('Buffer between bookings').value).toBe('15');       // my edit survived
  expect(screen.getByLabelText('Book up to').value).toBe('30');                    // ...on top of THEIR change
  await waitFor(() => expect(screen.getByText('5', { selector: 'dd' })).toBeTruthy());   // the panel now shows version 5
  await user.click(save());
  await waitFor(() => expect(screen.getByTestId('save-state').textContent).toMatch(/Saved at/));
  expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body.expectedVersion)).toEqual([4, 5]);
  expect(world.settings).toMatchObject({ bufferMinutes: 15, maxAdvanceDays: 30 });  // both admins' changes are kept
});

test('Redis down: the page says so, labels the data as database-backed, and saving still works', async () => {
  const user = userEvent.setup();
  const world = newWorld({ redis: 'down' });
  mockApi(world); mount();
  expect(await screen.findByText(/cache is offline, so settings are loading straight from the database/i)).toBeTruthy();
  expect(screen.getByTestId('source-badge').textContent).toMatch(/Loaded from database · cache unavailable/);
  await waitFor(() => expect(screen.getByTestId('cache-status').textContent).toBe('Cache offline · using database'));
  expect(screen.getByRole('button', { name: /refresh from database/i }).disabled).toBe(true);

  const buffer = screen.getByLabelText('Buffer between bookings');
  await user.clear(buffer); await user.type(buffer, '10');
  await user.click(save());
  await waitFor(() => expect(screen.getByTestId('save-state').textContent).toMatch(/Saved at .* · Cache will catch up when it is back/));
  expect(world.settings.bufferMinutes).toBe(10);
});

test('Redis comes back: the offline notice disappears by itself on the next status check', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const world = newWorld({ redis: 'down' });
    mockApi(world); mount();
    expect(await screen.findByText(/cache is offline/i)).toBeTruthy();
    world.redis = 'up';
    await vi.advanceTimersByTimeAsync(10500);                                  // status poll every 10 s
    await waitFor(() => expect(screen.getByTestId('cache-status').textContent).toBe('Cache online'));
  } finally { vi.useRealTimers(); }
});

test('API unreachable: falls back to this browser’s last copy, pauses editing, and recovers on Retry', async () => {
  const user = userEvent.setup();
  const world = newWorld({ settings: { ...DEFAULTS, bufferMinutes: 20 }, version: 7 });
  mockApi(world);
  const first = mount();
  expect((await screen.findByLabelText('Buffer between bookings')).value).toBe('20');   // this visit stores a snapshot
  first.unmount();

  world.dead = true;                                                            // the server goes away
  mockApi(world);
  world.user = owner; globalThis.fetch.mockImplementation(async (url) => {
    if (url === '/api/auth/me') return json({ user: owner, tenant: { id: 't1', name: 'Brightside Dental', slug: 'brightside', plan: 'pro', timezone: 'UTC' } });
    throw new TypeError('Failed to fetch');
  });
  mount();
  expect(await screen.findByText(/showing the last copy saved in this browser/i)).toBeTruthy();
  expect(screen.getByLabelText('Buffer between bookings').value).toBe('20');
  expect(screen.getByLabelText('Buffer between bookings').disabled).toBe(true);
  expect(screen.getByTestId('source-badge').textContent).toMatch(/Offline copy from this browser/);
  expect(save().disabled).toBe(true);

  world.dead = false; mockApi(world);                                           // the server returns
  await user.click(screen.getByRole('button', { name: /try again now/i }));
  await waitFor(() => expect(screen.getByLabelText('Buffer between bookings').disabled).toBe(false));
  expect(screen.queryByText(/showing the last copy/i)).toBeNull();
});

test('API unreachable and nothing stored: a clear error with a working Try again button', async () => {
  const user = userEvent.setup();
  const world = newWorld({ dead: false });
  mockApi(world);
  const original = globalThis.fetch;
  let fail = true;
  globalThis.fetch = vi.fn(async (url, opts) => {
    if (fail && url.startsWith('/api/settings') && !url.includes('cache')) throw new TypeError('Failed to fetch');
    return original(url, opts);
  });
  mount();
  expect(await screen.findByText(/you appear to be offline/i)).toBeTruthy();
  fail = false;
  await user.click(screen.getByRole('button', { name: /try again/i }));
  expect(await screen.findByLabelText('Default duration')).toBeTruthy();
});

test('"Refresh from database" clears this tenant’s cached copy and reloads', async () => {
  const user = userEvent.setup();
  const world = newWorld({ cached: true });
  const calls = mockApi(world); mount();
  await waitFor(() => expect(screen.getByTestId('entry-state').textContent).toMatch(/^Cached/));
  await user.click(screen.getByRole('button', { name: /refresh from database/i }));
  await waitFor(() => expect(calls.some((c) => c.path === '/settings/cache/purge' && c.method === 'POST')).toBe(true));
  expect(await screen.findByText('Reloaded from the database')).toBeTruthy();
});

test('members have no Settings page or menu entry (the API enforces it as well)', async () => {
  const world = newWorld({ user: member });
  mockApi(world); mount('/app/settings');
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull());
  await waitFor(() => expect(screen.getAllByRole('link', { name: /calendar/i }).length).toBeGreaterThan(0));
  expect(screen.queryAllByRole('link', { name: /settings/i })).toHaveLength(0);
});

test('form helpers: strings become typed values, and only differences are sent', () => {
  const form = settingsToForm({ ...DEFAULTS, bufferMinutes: 5 });
  expect(form.bufferMinutes).toBe('5');
  expect(toSettingsPayload({ ...form, bufferMinutes: '' })).toBeNull();
  expect(toSettingsPayload({ ...form, businessHoursStart: '18:00' })).toBeNull();           // closes before it opens
  expect(toSettingsPayload({ ...form, brandColor: '#abcdef' }).brandColor).toBe('#ABCDEF');
  const payload = toSettingsPayload({ ...form, bufferMinutes: '12' });
  expect(changedSettings(payload, { ...DEFAULTS, bufferMinutes: 5 })).toEqual({ bufferMinutes: 12 });
});
