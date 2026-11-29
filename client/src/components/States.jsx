import { describeError } from '../lib/api.js';

export function ErrorState({ error, onRetry }) {
  const { title, message } = describeError(error);
  return (
    <div role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-6 text-center">
      <p className="font-semibold text-danger">{title}</p>
      <p className="mt-1 text-sm text-ink/70">{message}</p>
      {onRetry && <button onClick={onRetry} className="btn mx-auto mt-4 !w-auto">Try again</button>}
    </div>
  );
}

export function EmptyState({ title, message, action }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-white p-8 text-center">
      <p className="font-semibold">{title}</p>
      {message && <p className="mt-1 text-sm text-ink/60">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ListSkeleton({ rows = 5 }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading bookings">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-[72px] rounded-xl border border-line bg-white motion-safe:animate-pulse" />
      ))}
    </div>
  );
}
