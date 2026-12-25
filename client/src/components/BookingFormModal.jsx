import { useRef, useState } from 'react';
import Modal from './Modal.jsx';
import Field from './Field.jsx';
import Alert from './Alert.jsx';
import { api, ApiError } from '../lib/api.js';
import { useToast } from '../lib/toast.jsx';
import { bookingFormSchema, STATUSES } from '../lib/validation.js';
import { useForm } from '../lib/useForm.js';
import { combine, toDateInput, toTimeInput } from '../lib/dates.js';
import { useSettings } from '../lib/SettingsContext.jsx';
import { addMinutes } from '../lib/settingsSchema.js';

function initialValues(booking, defaults, settings) {
  if (booking) {
    const s = new Date(booking.startsAt);
    const e = new Date(booking.endsAt);
    return {
      title: booking.title, clientName: booking.clientName, clientEmail: booking.clientEmail ?? '',
      date: toDateInput(s), startTime: toTimeInput(s), endTime: toTimeInput(e),
      status: booking.status, notes: booking.notes,
    };
  }
  // New booking: opens at the organization's opening time and lasts its default length (Settings page).
  const start = settings?.booking?.businessHours?.start ?? '09:00';
  const end = addMinutes(start, settings?.booking?.defaultDurationMinutes ?? 60);
  return {
    title: '', clientName: '', clientEmail: '',
    date: defaults?.date ?? toDateInput(new Date()), startTime: start, endTime: end,
    status: 'confirmed', notes: '',
  };
}

// Server field names -> form field names
const FIELD_MAP = { startsAt: 'startTime', endsAt: 'endTime' };

/** Create (no `booking`) or edit (`booking`) dialog. */
export default function BookingFormModal({ booking, defaults, onClose, onSaved, onConflict }) {
  const editing = Boolean(booking);
  const toast = useToast();
  const { settings } = useSettings();
  const form = useForm(bookingFormSchema, initialValues(booking, defaults, settings));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [retryNote, setRetryNote] = useState('');

  // One Idempotency-Key per logical submission. Automatic retries and manual re-clicks with the SAME
  // data reuse it (so the server can never create two bookings); changed data gets a new key.
  const keyRef = useRef({ key: crypto.randomUUID(), signature: '' });

  const submit = form.handleSubmit(async (data) => {
    const payload = {
      title: data.title, clientName: data.clientName, clientEmail: data.clientEmail || null,
      startsAt: combine(data.date, data.startTime).toISOString(),
      endsAt: combine(data.date, data.endTime).toISOString(),
      status: data.status,
      // Editing sends the version we loaded (the server rejects the save if someone else changed it meanwhile).
      // Notes are edited live in the booking view, so they are only part of the create form.
      ...(editing ? { expectedVersion: booking.version } : { notes: data.notes }),
    };
    const signature = JSON.stringify(payload);
    if (keyRef.current.signature !== signature) keyRef.current = { key: crypto.randomUUID(), signature };

    setBusy(true); setFormError(''); setRetryNote('');
    const opts = { onRetry: (n, max) => setRetryNote(`Connection problem. Retrying (${n} of ${max})…`) };
    try {
      const saved = editing
        ? await api.updateBooking(booking.id, payload, opts)
        : await api.createBooking(payload, keyRef.current.key, opts);
      toast.success(editing ? 'Booking updated' : 'Booking created', saved.title);
      onSaved(saved);
    } catch (e) {
      if (!(e instanceof ApiError)) return;
      if (e.code === 'EDIT_CONFLICT') { toast.fromError(e); onConflict?.(); return; }   // someone else saved first: show their version
      const mapped = Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [FIELD_MAP[k] ?? k, v]));
      form.setServerErrors(mapped);
      if (e.isTransient) toast.fromError(e, () => submit({ preventDefault() {} }));
      else setFormError(e.message);
    } finally { setBusy(false); setRetryNote(''); }
  });

  return (
    <Modal
      title={editing ? 'Edit booking' : 'New booking'}
      onClose={onClose}
      footer={
        <div>
          {retryNote && <p role="status" className="mb-3 text-sm text-ink/70">{retryNote}</p>}
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className="w-1/3 rounded-lg border border-line bg-white px-4 py-3 text-[15px] font-semibold hover:bg-mist">Cancel</button>
            <button form="booking-form" className="btn" disabled={busy}>
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Create booking'}
            </button>
          </div>
        </div>
      }
    >
      <form id="booking-form" onSubmit={submit} noValidate className="space-y-4">
        <Alert>{formError}</Alert>
        <Field label="Title" placeholder="Routine cleaning" {...form.bind('title')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Client name" autoComplete="off" {...form.bind('clientName')} />
          <Field label="Client email (optional)" type="email" autoComplete="off" {...form.bind('clientEmail')} />
        </div>
        <Field label="Date" type="date" {...form.bind('date')} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Starts" type="time" {...form.bind('startTime')} />
          <Field label="Ends" type="time" {...form.bind('endTime')} />
        </div>
        <Field label="Status" as="select" {...form.bind('status')}>
          {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </Field>
        {editing ? (
          <p className="rounded-lg bg-mist p-3 text-sm text-ink/70">Notes are edited live, together with your team, in the booking view.</p>
        ) : (
          <Field label="Notes (optional)" as="textarea" rows={4} placeholder="Anything the team should know" {...form.bind('notes')} />
        )}
      </form>
    </Modal>
  );
}
