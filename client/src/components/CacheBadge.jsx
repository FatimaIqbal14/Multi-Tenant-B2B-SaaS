import { Pill } from './BillingBits.jsx';

const mins = (s) => (s >= 90 ? `${Math.round(s / 60)} min` : `${s} s`);

/**
 * One small badge that tells an admin where the numbers on screen came from, in plain words:
 *   cache hit / loaded from the database / cache offline / viewing an offline copy ...
 * It never alarms: a down cache is "amber, everything still works", not "red, broken".
 */
export function describeCache(cache, source) {
  if (source === 'device') return { tone: 'bad', dot: 'bg-danger', label: 'Offline copy', hint: 'The server can’t be reached, so this is the last copy saved on this device.' };
  if (source === 'database-fallback') return { tone: 'warn', dot: 'bg-signal', label: 'Loaded from database', hint: 'The cached read failed, so the page asked the database directly.' };
  if (!cache) return { tone: 'muted', dot: 'bg-ink/30', label: 'Checking cache…', hint: '' };
  // A save made while Redis was unreachable is the most useful thing to say, so it wins over the generic "offline" label.
  if (cache.status === 'PENDING_INVALIDATION') return { tone: 'warn', dot: 'bg-signal', label: 'Saved · cache catching up', hint: 'Your changes are saved. The cache couldn’t be updated just now and will be cleared as soon as Redis is back, so nobody sees old values.' };
  if (cache.redis === 'disabled') return { tone: 'muted', dot: 'bg-ink/30', label: 'Cache off · using database', hint: 'No Redis is configured (REDIS_URL is blank). Everything works; reads go straight to the database.' };
  if (cache.redis === 'down' || cache.status === 'BYPASS') return { tone: 'warn', dot: 'bg-signal', label: 'Cache offline · using database', hint: 'Redis is unreachable. Settings load from and save to the database directly, and the cache resumes by itself when Redis returns.' };
  switch (cache.status) {
    case 'HIT': return { tone: 'good', dot: 'bg-harbor-500', label: 'Served from cache', hint: cache.ttlSeconds != null ? `This entry refreshes automatically in about ${mins(cache.ttlSeconds)}, or immediately when anyone saves.` : '' };
    case 'MISS': return { tone: 'muted', dot: 'bg-harbor-300', label: 'Loaded from database · now cached', hint: 'Nothing was cached yet. The next read will be served from cache.' };
    case 'REFRESH': return { tone: 'good', dot: 'bg-harbor-500', label: 'Refreshed from database', hint: 'The cached copy was rebuilt from the database.' };
    case 'UPDATED': return { tone: 'good', dot: 'bg-harbor-500', label: 'Saved · cache updated', hint: 'The database and the cache both have your changes.' };
    default: return { tone: 'muted', dot: 'bg-ink/30', label: cache.status, hint: '' };
  }
}

export function CacheBadge({ cache, source }) {
  const d = describeCache(cache, source);
  return (
    <span data-testid="cache-badge" title={d.hint} className="inline-flex items-center gap-1.5">
      <span className={`h-2 w-2 rounded-full ${d.dot}`} aria-hidden="true" />
      <Pill tone={d.tone}>{d.label}</Pill>
    </span>
  );
}

/** Save state next to the Save button: unsaved / saving / saved / failed. Announced politely to screen readers. */
export function SaveStatus({ state, dirty, savedAt, readOnly }) {
  let node;
  if (readOnly) node = <span className="text-ink/60">Editing is paused while offline</span>;
  else if (state === 'saving') node = (
    <span className="flex items-center gap-2 text-ink/70">
      <span className="h-3.5 w-3.5 rounded-full border-2 border-harbor-500 border-t-transparent motion-safe:animate-spin" aria-hidden="true" />Saving…
    </span>);
  else if (state === 'conflict') node = <span className="font-medium text-danger">Out of date. Choose which version to keep</span>;
  else if (state === 'error') node = <span className="font-medium text-danger">Couldn’t save. Your changes are still here</span>;
  else if (state === 'invalid') node = <span className="font-medium text-danger">Fix the highlighted fields to save</span>;
  else if (dirty) node = <span className="flex items-center gap-2 font-medium"><span className="h-2 w-2 rounded-full bg-signal" aria-hidden="true" />Unsaved changes</span>;
  else node = (
    <span className="flex items-center gap-2 text-harbor">
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 10.5 4 4 8-9" /></svg>
      All changes saved{state === 'saved' && savedAt ? ` · ${savedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}
    </span>);
  return <p data-testid="save-status" role="status" aria-live="polite" className="text-sm">{node}</p>;
}
