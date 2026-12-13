import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import BookingFormModal from '../src/components/BookingFormModal.jsx';
import { ToastProvider } from '../src/lib/toast.jsx';

afterEach(() => { globalThis.fetch = () => Promise.reject(new TypeError('network disabled between tests')); });

const booking = {
  id: 'b1', version: 3, title: 'Crown fitting', clientName: 'Daniel Reyes', clientEmail: null, status: 'confirmed',
  startsAt: '2027-03-01T10:00:00.000Z', endsAt: '2027-03-01T11:00:00.000Z', notes: 'live notes live elsewhere',
};
const json = (data, status) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

test('editing sends the version you loaded (and never the notes); a conflict is explained, not silently overwritten', async () => {
  const user = userEvent.setup();
  const sent = [];
  globalThis.fetch = vi.fn(async (_url, opts) => {
    sent.push(JSON.parse(opts.body));
    return json({ error: { code: 'EDIT_CONFLICT', message: 'Someone else changed this booking while you were editing. Your changes were not saved.', requestId: 'r1' } }, 409);
  });
  const onConflict = vi.fn(); const onSaved = vi.fn();
  render(<ToastProvider><BookingFormModal booking={booking} onClose={() => {}} onSaved={onSaved} onConflict={onConflict} /></ToastProvider>);

  expect(screen.queryByLabelText(/notes/i)).toBeNull();                         // notes are edited live elsewhere
  expect(screen.getByText(/notes are edited live/i)).toBeTruthy();
  await user.clear(screen.getByLabelText('Title'));
  await user.type(screen.getByLabelText('Title'), 'Crown fitting (moved)');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));

  await waitFor(() => expect(onConflict).toHaveBeenCalledTimes(1));
  expect(sent[0].expectedVersion).toBe(3);
  expect('notes' in sent[0]).toBe(false);
  expect(sent[0].title).toBe('Crown fitting (moved)');
  expect(onSaved).not.toHaveBeenCalled();
  expect(await screen.findByText(/someone else changed this booking/i)).toBeTruthy();   // toast
});
