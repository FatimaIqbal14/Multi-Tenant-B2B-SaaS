import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import App from '../src/App.jsx';
import ErrorBoundary from '../src/components/ErrorBoundary.jsx';
import { AuthProvider } from '../src/lib/AuthContext.jsx';
import { ToastProvider } from '../src/lib/toast.jsx';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; vi.restoreAllMocks(); });
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const signedOut = () => vi.fn(async () => reply(401, { error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } }));
const mount = (path) => render(
  <MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>);

test('an unknown address shows the 404 page', async () => {
  globalThis.fetch = signedOut();
  mount('/no/such/page');
  expect(await screen.findByRole('heading', { name: /can’t find that page/i })).toBeTruthy();
  expect(screen.getByRole('link', { name: /go to sign in/i })).toBeTruthy();
});

test('a broken server shows the 500 page (not the login page) and recovers on retry', async () => {
  globalThis.fetch = vi.fn(async () => reply(500, { error: { code: 'INTERNAL_ERROR', message: 'boom', requestId: 'abcdef123456' } }));
  mount('/login');
  expect(await screen.findByRole('heading', { name: /something went wrong/i })).toBeTruthy();
  expect(screen.getByText('abcdef12')).toBeTruthy();
  globalThis.fetch = signedOut();
  await userEvent.click(screen.getByRole('button', { name: /try again/i }));
  expect(await screen.findByRole('button', { name: /^sign in$/i })).toBeTruthy();
});

test('a crash while rendering shows the error screen instead of a blank page', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const Broken = () => { throw new Error('render failed'); };
  render(<MemoryRouter><ErrorBoundary resetKey="a"><Broken /></ErrorBoundary></MemoryRouter>);
  expect(screen.getByRole('alert')).toBeTruthy();
});
