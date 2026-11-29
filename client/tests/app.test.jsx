import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import App from '../src/App.jsx';
import { AuthProvider } from '../src/lib/AuthContext.jsx';
import { ToastProvider } from '../src/lib/toast.jsx';
import { api, ApiError } from '../src/lib/api.js';

const mount = (path) => render(
  <MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>);

test('login -> calendar shows seeded bookings -> list -> detail -> create -> validation', async () => {
  const user = userEvent.setup();
  mount('/login');

  // client-side validation blocks an empty submit
  await user.click(await screen.findByRole('button', { name: /^sign in$/i }));
  expect(await screen.findByText('Use at least 3 characters')).toBeTruthy();

  await user.type(screen.getByLabelText(/organization address/i), 'brightside-dental');
  await user.type(screen.getByLabelText(/^email/i), 'owner@brightside.test');
  await user.type(screen.getByLabelText(/^password/i), 'Password123!');
  await user.click(screen.getByRole('button', { name: /^sign in$/i }));

  // calendar page renders, sidebar shows the tenant
  expect(await screen.findByRole('button', { name: /new booking/i })).toBeTruthy();
  expect((await screen.findAllByText(/Brightside Dental/)).length).toBeGreaterThan(0);

  // list page with seeded data
  await user.click(screen.getAllByRole('link', { name: /bookings/i })[0]);
  expect(await screen.findByText(/Showing 1–/)).toBeTruthy();
  expect((await screen.findAllByText(/Routine cleaning|Crown fitting|New patient exam/)).length).toBeGreaterThan(0);

  // detail
  await user.click((await screen.findAllByText(/Routine cleaning|Crown fitting|New patient exam/))[0]);
  const detail = await screen.findByRole('dialog', {}, { timeout: 5000 });
  expect(await within(detail).findByText(/Created by/)).toBeTruthy();
  expect(within(detail).getByRole('button', { name: /edit booking/i })).toBeTruthy();
  await user.click(within(detail).getByRole('button', { name: /close/i }));

  // create: validation, then success
  await user.click(screen.getAllByRole('button', { name: /new booking/i })[0]);
  const form = await screen.findByRole('dialog');
  await user.clear(within(form).getByLabelText(/ends/i));
  await user.type(within(form).getByLabelText(/ends/i), '08:00');
  await user.click(within(form).getByRole('button', { name: /create booking/i }));
  expect(await within(form).findByText('Enter a title')).toBeTruthy();
  expect(within(form).getByText('End time must be after the start time')).toBeTruthy();

  await user.type(within(form).getByLabelText(/^title/i), 'UI test booking');
  await user.type(within(form).getByLabelText(/client name/i), 'Ui Tester');
  await user.clear(within(form).getByLabelText(/ends/i));
  await user.type(within(form).getByLabelText(/ends/i), '10:30');
  await user.click(within(form).getByRole('button', { name: /create booking/i }));
  expect(await screen.findByText('Booking created')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('Enter a title')).toBeNull());
});

test('api retry: POST with key retries network errors; POST without key does not; DELETE 404 = success', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  const flaky = (failures, ok) => vi.fn(async () => { calls++; if (calls <= failures) throw new TypeError('network'); return ok(); });
  const okJson = () => new Response(JSON.stringify({ id: 'x' }), { status: 201, headers: { 'Content-Type': 'application/json' } });

  calls = 0; globalThis.fetch = flaky(2, okJson);
  const retries = [];
  const r = await api.createBooking({ a: 1 }, 'key-12345678', { onRetry: (n) => retries.push(n) });
  expect(r.id).toBe('x'); expect(calls).toBe(3); expect(retries).toEqual([2, 3]);

  calls = 0; globalThis.fetch = flaky(1, okJson);
  await expect(api.login({})).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  expect(calls).toBe(1);

  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'gone' } }), { status: 404, headers: { 'Content-Type': 'application/json' } }));
  await expect(api.deleteBooking('id')).resolves.toBeUndefined();

  calls = 0; globalThis.fetch = vi.fn(async () => { calls++; return calls < 3 ? new Response('{}', { status: 503 }) : new Response('{"data":[]}', { status: 200 }); });
  expect((await api.listBookings({})).data).toEqual([]); expect(calls).toBe(3);
  globalThis.fetch = real;
});
