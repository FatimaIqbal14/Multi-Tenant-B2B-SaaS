import { useState } from 'react';
import BookingRow from '../components/BookingRow.jsx';
import { ErrorState, EmptyState, ListSkeleton } from '../components/States.jsx';
import { api } from '../lib/api.js';
import { useApi, useDebounced } from '../lib/useApi.js';
import { useBookingsUI } from '../lib/BookingsContext.jsx';

const PAGE_SIZE = 10;
const selectClass = 'input !w-auto';

export default function BookingsListPage() {
  const { version, openDetail, openCreate } = useBookingsUI();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [range, setRange] = useState('upcoming');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim(), 300);

  const { data, error, loading, reload } = useApi(() => {
    const now = new Date().toISOString();
    return api.listBookings({
      q, status, page, limit: PAGE_SIZE,
      ...(range === 'upcoming' && { from: now }),
      ...(range === 'past' && { to: now, order: 'desc' }),
    });
  }, [q, status, range, page, version]);

  const filtersActive = Boolean(q || status || range !== 'upcoming');
  const clear = () => { setSearch(''); setStatus(''); setRange('upcoming'); setPage(1); };
  const change = (setter) => (e) => { setter(e.target.value); setPage(1); };

  const meta = data?.meta;
  const first = meta && meta.total ? (meta.page - 1) * meta.limit + 1 : 0;
  const last = meta ? Math.min(meta.page * meta.limit, meta.total) : 0;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Bookings</h1>
        <button onClick={() => openCreate()} className="btn !w-auto">New booking</button>
      </div>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row">
        <input type="search" value={search} onChange={change(setSearch)} placeholder="Search title or client"
          aria-label="Search bookings" className="input sm:flex-1" />
        <div className="flex gap-3">
          <select value={range} onChange={change(setRange)} aria-label="Time range" className={`${selectClass} flex-1`}>
            <option value="upcoming">Upcoming</option>
            <option value="past">Past</option>
            <option value="all">All time</option>
          </select>
          <select value={status} onChange={change(setStatus)} aria-label="Status" className={`${selectClass} flex-1`}>
            <option value="">Any status</option>
            <option value="confirmed">Confirmed</option>
            <option value="pending">Pending</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {error && !data ? (
        <ErrorState error={error} onRetry={reload} />
      ) : !data ? (
        <ListSkeleton />
      ) : data.data.length === 0 ? (
        !q && !status && range === 'all' ? (
          <EmptyState title="No bookings yet" message="Create your first booking to see it here."
            action={<button className="btn !w-auto" onClick={() => openCreate()}>New booking</button>} />
        ) : !q && !status && range === 'past' ? (
          <EmptyState title="No past bookings" message="Bookings move here once they have ended."
            action={<button className="btn !w-auto" onClick={clear}>Show upcoming</button>} />
        ) : filtersActive ? (
          <EmptyState title="No bookings match" message="Try a different search or filter."
            action={<button className="btn !w-auto" onClick={clear}>Clear filters</button>} />
        ) : (
          <EmptyState title="No upcoming bookings" message="Create your first booking to see it here."
            action={<button className="btn !w-auto" onClick={() => openCreate()}>New booking</button>} />
        )
      ) : (
        <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <div className="space-y-3">{data.data.map((b) => <BookingRow key={b.id} booking={b} onOpen={openDetail} showDate />)}</div>
          <div className="mt-6 flex items-center justify-between gap-3 text-sm text-ink/70">
            <p>Showing {first}–{last} of {meta.total}</p>
            <div className="flex gap-2">
              <button disabled={meta.page <= 1} onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-line bg-white px-3.5 py-2 font-semibold hover:bg-mist disabled:opacity-40">Previous</button>
              <button disabled={meta.page >= meta.totalPages} onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-line bg-white px-3.5 py-2 font-semibold hover:bg-mist disabled:opacity-40">Next</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
