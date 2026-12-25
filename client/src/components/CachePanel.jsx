import { Pill } from './BillingBits.jsx';
import { useCacheStatus, useCountdown } from '../lib/useCacheStatus.js';

const SOURCE = {
  cache: { tone: 'good', label: 'Served from cache', hint: 'HIT: answered by Redis, no database query' },
  database: { tone: 'good', label: 'Read from database, now cached', hint: 'MISS: loaded from PostgreSQL and stored in Redis' },
  'database-fallback': { tone: 'warn', label: 'Cache offline: read from database', hint: 'BYPASS: Redis is unreachable, so PostgreSQL answered' },
  'database-uncached': { tone: 'muted', label: 'Caching not enabled', hint: 'No REDIS_URL configured on the server' },
};
const REDIS = {
  up: { tone: 'good', label: 'Redis connected' },
  down: { tone: 'warn', label: 'Redis unreachable' },
  disabled: { tone: 'muted', label: 'Redis not configured' },
};
const DOT = { good: 'bg-harbor-500', warn: 'bg-signal', muted: 'bg-ink/30' };

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** What the cache is doing right now, in plain language. It must keep working even when the cache itself is down. */
export default function CachePanel({ lastRead, lastWrite, refreshKey, onPurge, purging }) {
  const { status, unavailable, fetchedAt } = useCacheStatus(refreshKey);
  const entry = status?.entry ?? null;
  const left = useCountdown(entry?.ttlSeconds ?? null, fetchedAt);
  const redisState = status ? REDIS[status.redis.status] : null;
  const source = lastRead ? SOURCE[lastRead.source] : null;
  const canPurge = status?.redis.status === 'up';
  const m = status?.metrics;

  return (
    <aside aria-labelledby="cache-heading" className="rounded-xl border border-line bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 id="cache-heading" className="text-lg font-semibold">Cache</h2>
        {redisState && <Pill tone={redisState.tone}>{redisState.label}</Pill>}
        {!status && unavailable && <Pill tone="muted">Status unavailable</Pill>}
      </div>

      {source && (
        <div data-testid="cache-source" className="mt-4 flex items-start gap-2.5">
          <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[source.tone]}`} aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold">{source.label}</p>
            <p className="text-xs text-ink/60">{source.hint}</p>
          </div>
        </div>
      )}

      {lastWrite && (
        <p data-testid="cache-write" className="mt-3 rounded-lg bg-mist p-2.5 text-xs text-ink/70">
          {lastWrite.refreshed
            ? 'Your last save refreshed the cache straight away.'
            : lastWrite.invalidationQueued
              ? 'Your last save went to the database. The old cached copy will be removed the moment Redis is back.'
              : 'Your last save went to the database.'}
        </p>
      )}

      <dl className="mt-4 space-y-2 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-ink/60">Cached entry</dt>
          <dd data-testid="cache-entry" className="font-medium">
            {entry ? `v${entry.version}${left != null ? ` · expires in ${mmss(left)}` : ''}` : status ? 'None (next read fills it)' : '…'}
          </dd>
        </div>
        {status && (
          <div className="flex justify-between gap-3">
            <dt className="text-ink/60">Time to live</dt>
            <dd className="font-medium">{mmss(status.ttlSecondsConfigured)} (±10%)</dd>
          </div>
        )}
      </dl>

      {m && (
        <dl data-testid="cache-metrics" className="mt-4 grid grid-cols-4 gap-2 text-center">
          {[['Hits', m.hits], ['Misses', m.misses], ['Bypassed', m.fallbacks], ['Cleared', m.invalidations]].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-mist px-1 py-2">
              <dd className="text-lg font-semibold leading-none">{value}</dd>
              <dt className="mt-1 text-[11px] text-ink/60">{label}</dt>
            </div>
          ))}
        </dl>
      )}
      {status?.pendingInvalidations > 0 && (
        <p role="status" className="mt-3 text-xs text-[#7A5200]">{status.pendingInvalidations} cache entr{status.pendingInvalidations === 1 ? 'y' : 'ies'} waiting to be cleared when Redis returns.</p>
      )}

      <button type="button" onClick={onPurge} disabled={!canPurge || purging}
        className="mt-4 w-full rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold hover:bg-mist disabled:cursor-not-allowed disabled:opacity-50">
        {purging ? 'Clearing…' : 'Reload from database'}
      </button>
      <p className="mt-3 text-xs leading-relaxed text-ink/50">
        Settings are read from Redis when it is available (fast). A save writes to the database first, then refreshes the cache. If Redis goes down, the app simply reads the database.
        <span className="block pt-1">Counters are for this API process since it started.</span>
      </p>
    </aside>
  );
}
