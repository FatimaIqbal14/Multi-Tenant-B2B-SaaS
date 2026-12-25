import { shortDate } from './BillingBits.jsx';

const DOT = { good: 'bg-harbor-500', warn: 'bg-signal', bad: 'bg-danger', muted: 'bg-ink/30' };
const TEXT = { good: 'text-harbor', warn: 'text-[#7A5200]', bad: 'text-danger', muted: 'text-ink/60' };

/** One glanceable answer to "is my work safe?" for a settings form. */
export default function SaveIndicator({ state, dirty, cacheResult, updatedAt, updatedBy }) {
  let tone = 'good';
  let label = 'All changes saved';
  let detail = updatedAt ? `Last saved ${updatedBy ? `by ${updatedBy} ` : ''}on ${shortDate(updatedAt)}` : 'Using default settings';

  if (state === 'saving') {
    [tone, label, detail] = ['muted', 'Saving…', 'Writing to the database'];
  } else if (state === 'error') {
    [tone, label, detail] = ['bad', 'Couldn’t save', 'Your edits are still here. Fix the highlighted fields or retry.'];
  } else if (state === 'conflict') {
    [tone, label, detail] = ['bad', 'Out of date', 'Someone saved first. Load the latest settings to continue.'];
  } else if (dirty) {
    [tone, label, detail] = ['warn', 'Unsaved changes', 'Nothing is saved until you press Save changes'];
  } else if (state === 'saved') {
    label = 'Saved';
    detail = cacheResult?.refreshed
      ? 'Database updated and cache refreshed'
      : 'Database updated. The cache is offline and will catch up when it returns';
    tone = cacheResult?.refreshed ? 'good' : 'warn';
  }

  return (
    <div role="status" aria-live="polite" data-testid="save-indicator" className="flex items-start gap-2.5">
      {state === 'saving'
        ? <span className="mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-harbor-500 border-t-transparent motion-safe:animate-spin" aria-hidden="true" />
        : <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[tone]}`} aria-hidden="true" />}
      <div>
        <p className={`text-sm font-semibold leading-tight ${TEXT[tone]}`}>{label}</p>
        <p className="text-xs text-ink/60">{detail}</p>
      </div>
    </div>
  );
}
