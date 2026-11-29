import { useState } from 'react';
import Modal from './Modal.jsx';
import StatusPill from './StatusPill.jsx';
import { ErrorState } from './States.jsx';
import { api } from '../lib/api.js';
import { useApi } from '../lib/useApi.js';
import { useAuth } from '../lib/AuthContext.jsx';
import { useToast } from '../lib/toast.jsx';
import { fmtDate, fmtDuration, fmtTimeRange } from '../lib/dates.js';

const Row = ({ label, children }) => (
  <div className="grid grid-cols-[88px_1fr] gap-3 py-2.5 sm:grid-cols-[110px_1fr]">
    <dt className="text-sm text-ink/60">{label}</dt>
    <dd className="min-w-0 break-words text-[15px]">{children}</dd>
  </div>
);

export default function BookingDetailModal({ id, onClose, onEdit, onDeleted, version }) {
  const { session } = useAuth();
  const toast = useToast();
  const { data: booking, error, loading, reload } = useApi(() => api.getBooking(id), [id, version]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const me = session.user;
  const canModify = booking && (me.role === 'owner' || me.role === 'admin' || booking.createdBy.id === me.id);

  async function remove() {
    setBusy(true);
    try {
      await api.deleteBooking(id);
      toast.success('Booking deleted', booking.title);
      onDeleted();
    } catch (e) { toast.fromError(e, remove); }
    finally { setBusy(false); }
  }

  let footer;
  if (booking && canModify) {
    footer = confirming ? (
      <div>
        <p className="mb-3 text-sm">Delete “{booking.title}”? This can’t be undone.</p>
        <div className="flex gap-3">
          <button className="w-1/2 rounded-lg border border-line bg-white px-4 py-3 text-[15px] font-semibold hover:bg-mist" onClick={() => setConfirming(false)} disabled={busy}>Keep booking</button>
          <button className="w-1/2 rounded-lg bg-danger px-4 py-3 text-[15px] font-semibold text-white hover:bg-danger/90 disabled:opacity-60" onClick={remove} disabled={busy}>
            {busy ? 'Deleting…' : 'Delete booking'}
          </button>
        </div>
      </div>
    ) : (
      <div className="flex gap-3">
        <button className="w-1/3 rounded-lg border border-danger/40 bg-white px-4 py-3 text-[15px] font-semibold text-danger hover:bg-danger/5" onClick={() => setConfirming(true)}>Delete</button>
        <button className="btn" onClick={() => onEdit(booking)}>Edit booking</button>
      </div>
    );
  }

  return (
    <Modal title={booking?.title ?? 'Booking'} onClose={onClose} footer={footer}>
      {loading && !booking && <div className="h-40 rounded-lg bg-mist motion-safe:animate-pulse" aria-busy="true" />}
      {error && !booking && <ErrorState error={error} onRetry={reload} />}
      {booking && (
        <>
          <div className="mb-2"><StatusPill status={booking.status} /></div>
          <dl className="divide-y divide-line">
            <Row label="When">
              {fmtDate(booking.startsAt, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              <span className="block text-ink/70">{fmtTimeRange(booking.startsAt, booking.endsAt)} ({fmtDuration(booking.startsAt, booking.endsAt)})</span>
            </Row>
            <Row label="Client">
              {booking.clientName}
              {booking.clientEmail && <a className="link block" href={`mailto:${booking.clientEmail}`}>{booking.clientEmail}</a>}
            </Row>
            <Row label="Notes">{booking.notes ? <span className="whitespace-pre-wrap">{booking.notes}</span> : <span className="text-ink/50">No notes</span>}</Row>
            <Row label="Created by">{booking.createdBy.name}</Row>
            <Row label="Last updated">{fmtDate(booking.updatedAt, { month: 'short', day: 'numeric', year: 'numeric' })}</Row>
          </dl>
          {!canModify && <p className="mt-3 rounded-lg bg-mist p-3 text-sm text-ink/70">Only {booking.createdBy.name} or an admin can edit this booking.</p>}
        </>
      )}
    </Modal>
  );
}
