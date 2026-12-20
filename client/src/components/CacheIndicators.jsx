import { Pill } from './BillingBits.jsx';

const clock = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export function formatSeconds(n) {
  if (n == null) return '';
  if (n < 60) return `${n}s`;
  return `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, '0')}s`;
}

/** Is Redis reachable right now? (live, from /settings/cache-status) */
export function CacheStatusPill({ status }) {
  const map = {
    checking: ['muted', 'Checking cache…'],
    up: ['good', 'Cache online'],
    down: ['warn', 'Cache offline · using database'],
    disabled: ['muted', 'Cache not configured'],
    unknown: ['warn', 'Cache status unknown'],
  };
  const [tone, label] = map[status] ?? map.unknown;
  return <span data-testid="cache-status"><Pill tone={tone}>{label}</Pill></span>;
}

/** Where did the numbers on this screen come from? (what the last load reported) */
export function SourceBadge({ source, meta, snapshotAt }) {
  let tone = 'muted'; let label = 'Loading…';
  if (source === 'browser') { tone = 'warn'; label = `Offline copy from this browser${snapshotAt ? ` · saved ${clock(snapshotAt)}` : ''}`; }
  else if (meta?.cache === 'hit') { tone = 'good'; label = `Loaded from cache${meta.expiresInSeconds ? ` · refreshes in ${formatSeconds(meta.expiresInSeconds)}` : ''}`; }
  else if (meta?.cache === 'miss') { tone = 'good'; label = 'Loaded from database · now cached'; }
  else if (meta?.cache === 'bypass') { tone = 'warn'; label = 'Loaded from database · cache unavailable'; }
  else if (meta?.cache === 'disabled') { label = 'Loaded from database'; }
  return <span data-testid="source-badge"><Pill tone={tone}>{label}</Pill></span>;
}

const Spinner = () => <span className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-harbor-500 border-t-transparent motion-safe:animate-spin" aria-hidden="true" />;
const Dot = ({ cls }) => <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${cls}`} aria-hidden="true" />;

const CACHE_AFTER_SAVE = {
  invalidated: 'Cache refreshed',
  'invalidation-deferred': 'Cache will catch up when it is back',
  disabled: '',
};

/** The save state of the form: unsaved / invalid / saving / saved / error / conflict. */
export function SaveIndicator({ phase, dirty, valid, savedAt, cacheOutcome, message }) {
  let node;
  if (phase === 'saving') node = <><Spinner /><span>Saving…</span></>;
  else if (phase === 'conflict') node = <><Dot cls="bg-danger" /><span>Not saved: someone else changed these settings</span></>;
  else if (phase === 'error' && dirty) node = <><Dot cls="bg-danger" /><span>{message || 'Couldn’t save. Your changes are still here.'}</span></>;
  else if (dirty && !valid) node = <><Dot cls="bg-danger" /><span>Fix the highlighted fields to save</span></>;
  else if (dirty) node = <><Dot cls="bg-signal" /><span>Unsaved changes</span></>;
  else if (phase === 'saved') {
    const extra = CACHE_AFTER_SAVE[cacheOutcome];
    node = <><Dot cls="bg-harbor-500" /><span>Saved{savedAt ? ` at ${clock(savedAt)}` : ''}{extra ? ` · ${extra}` : ''}</span></>;
  } else node = <><Dot cls="bg-harbor-500/40" /><span>All changes saved</span></>;
  return <p role="status" aria-live="polite" data-testid="save-state" className="flex items-center gap-2 text-sm text-ink/80">{node}</p>;
}
