import { useMemo, useState } from 'react';
import BookingRow from '../components/BookingRow.jsx';
import { ErrorState, EmptyState } from '../components/States.jsx';
import { STYLES, DOT } from '../components/StatusPill.jsx';
import { api } from '../lib/api.js';
import { useApi } from '../lib/useApi.js';
import { useBookingsUI } from '../lib/BookingsContext.jsx';
import { dayKey, fmtDate, fmtMonth, fmtTime, monthGrid, sameDay, toDateInput } from '../lib/dates.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function CalendarPage() {
  const { version, openDetail, openCreate } = useBookingsUI();
  const today = new Date();
  const [cursor, setCursor] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState(today);

  const cells = useMemo(() => monthGrid(cursor), [cursor]);
  const from = cells[0];
  const to = new Date(cells[41].getFullYear(), cells[41].getMonth(), cells[41].getDate() + 1);

  const { data, error, loading, reload } = useApi(
    () => api.listBookings({ from: from.toISOString(), to: to.toISOString(), limit: 200 }),
    [from.getTime(), version],
  );

  const byDay = useMemo(() => {
    const map = {};
    for (const b of data?.data ?? []) (map[dayKey(b.startsAt)] ??= []).push(b);
    return map;
  }, [data]);

  const goTo = (monthDate) => {
    const isCurrent = monthDate.getFullYear() === today.getFullYear() && monthDate.getMonth() === today.getMonth();
    setCursor(monthDate);
    setSelected(isCurrent ? today : monthDate);
  };
  const shift = (n) => goTo(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1));
  const dayBookings = byDay[dayKey(selected)] ?? [];

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{fmtMonth(cursor)}</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => goTo(new Date(today.getFullYear(), today.getMonth(), 1))}
            className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold hover:bg-mist">Today</button>
          <button onClick={() => shift(-1)} aria-label="Previous month" className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold hover:bg-mist">‹</button>
          <button onClick={() => shift(1)} aria-label="Next month" className="rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-semibold hover:bg-mist">›</button>
        </div>
      </div>

      {error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : (
        <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <div className="overflow-hidden rounded-xl border-l border-t border-line">
            <div className="grid grid-cols-7">
              {WEEKDAYS.map((d) => (
                <div key={d} className="border-b border-r border-line bg-mist px-2 py-2 text-center text-xs font-semibold text-ink/60">
                  <span className="sm:hidden">{d[0]}</span><span className="hidden sm:inline">{d}</span>
                </div>
              ))}
              {cells.map((d) => {
                const list = byDay[dayKey(d)] ?? [];
                const inMonth = d.getMonth() === cursor.getMonth();
                const isToday = sameDay(d, today);
                const isSelected = sameDay(d, selected);
                return (
                  <button
                    key={d.toISOString()} type="button" onClick={() => setSelected(d)} aria-pressed={isSelected}
                    aria-label={`${fmtDate(d, { weekday: 'long', month: 'long', day: 'numeric' })}, ${list.length} ${list.length === 1 ? 'booking' : 'bookings'}`}
                    className={`flex min-h-[58px] flex-col gap-1 border-b border-r border-line p-1.5 text-left sm:min-h-[108px] sm:p-2
                      ${inMonth ? 'bg-white hover:bg-mist/70' : 'bg-mist/60 text-ink/40'} ${isSelected ? 'relative z-10 ring-2 ring-inset ring-harbor-500' : ''}`}
                  >
                    <span className={`text-sm font-medium ${isToday ? 'grid h-6 w-6 place-items-center rounded-full bg-harbor text-white' : ''}`}>{d.getDate()}</span>
                    <span className="hidden space-y-1 sm:block">
                      {list.slice(0, 2).map((b) => (
                        <span key={b.id} className={`block truncate rounded px-1.5 py-0.5 text-xs font-medium ${STYLES[b.status]} ${b.status === 'cancelled' ? 'line-through' : ''}`}>
                          {fmtTime(b.startsAt)} {b.title}
                        </span>
                      ))}
                      {list.length > 2 && <span className="block px-1.5 text-xs font-medium text-ink/60">+{list.length - 2} more</span>}
                    </span>
                    <span className="flex flex-wrap gap-0.5 sm:hidden">
                      {list.slice(0, 4).map((b) => <span key={b.id} className={`h-1.5 w-1.5 rounded-full ${DOT[b.status]}`} />)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {data && data.data.length === 0 && (
        <p className="mt-4 rounded-lg border border-dashed border-line bg-white p-4 text-center text-sm text-ink/60">
          No bookings in {fmtMonth(cursor)} yet. Pick a day to add the first one.
        </p>
      )}

      <section className="mt-8" aria-live="polite">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{fmtDate(selected, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
          <button onClick={() => openCreate({ date: toDateInput(selected) })}
            className="shrink-0 whitespace-nowrap rounded-lg border border-harbor-500/40 bg-white px-3.5 py-2 text-sm font-semibold text-harbor hover:bg-harbor/5">Add booking</button>
        </div>
        {dayBookings.length ? (
          <div className="space-y-3">{dayBookings.map((b) => <BookingRow key={b.id} booking={b} onOpen={openDetail} />)}</div>
        ) : (
          <EmptyState title="Nothing booked" message="Pick another day, or add a booking for this one."
            action={<button className="btn !w-auto" onClick={() => openCreate({ date: toDateInput(selected) })}>Add booking</button>} />
        )}
      </section>
    </div>
  );
}
