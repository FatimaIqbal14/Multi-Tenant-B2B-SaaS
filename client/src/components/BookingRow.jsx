import StatusPill from './StatusPill.jsx';
import { fmtDate, fmtTimeRange } from '../lib/dates.js';

/** One booking as a tappable row. `showDate` adds a date tile (list view); the calendar agenda omits it. */
export default function BookingRow({ booking, onOpen, showDate = false }) {
  const muted = booking.status === 'cancelled';
  return (
    <button type="button" onClick={() => onOpen(booking.id)}
      className="flex w-full items-center gap-4 rounded-xl border border-line bg-white p-3.5 text-left transition-colors hover:border-harbor-500/50 hover:bg-white/60 sm:p-4">
      {showDate && (
        <div className="w-14 shrink-0 rounded-lg bg-mist py-1.5 text-center">
          <div className="text-xs font-medium text-ink/60">{fmtDate(booking.startsAt, { month: 'short' })}</div>
          <div className="text-xl font-semibold leading-tight">{new Date(booking.startsAt).getDate()}</div>
        </div>
      )}
      {/* On phones the status sits under the text, so titles and times get the full width instead of being cut off. */}
      <div className="min-w-0 flex-1">
        <p className={`break-words font-semibold sm:truncate ${muted ? 'text-ink/50 line-through' : ''}`}>{booking.title}</p>
        <p className="text-sm text-ink/60 sm:truncate">
          <span className="whitespace-nowrap">{fmtTimeRange(booking.startsAt, booking.endsAt)}</span> · {booking.clientName}
        </p>
        <span className="mt-1.5 inline-block sm:hidden"><StatusPill status={booking.status} /></span>
      </div>
      <span className="hidden sm:block"><StatusPill status={booking.status} /></span>
    </button>
  );
}
