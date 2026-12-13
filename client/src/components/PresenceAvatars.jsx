import { initials } from '../lib/colors.js';

const MAX_SHOWN = 4;

/** Who is looking at this booking right now. You first; the ring colour is each person's cursor colour. */
export default function PresenceAvatars({ peers }) {
  const shown = peers.slice(0, MAX_SHOWN);
  const extra = peers.length - shown.length;
  const label = peers.length
    ? `People here now: ${peers.map((p) => (p.self ? `${p.user.name} (you)` : p.user.name)).join(', ')}`
    : 'No one else is here';

  return (
    <div role="group" aria-label={label} className="flex items-center -space-x-2">
      {shown.map((p) => (
        <span
          key={p.user.id}
          title={p.self ? `${p.user.name} (you)` : p.user.name}
          style={{ backgroundColor: p.user.color }}
          className={`grid h-8 w-8 place-items-center rounded-full border-2 border-white text-xs font-bold text-white ${p.typing && !p.self ? 'ring-2 ring-signal motion-safe:animate-pulse' : ''}`}
        >
          {initials(p.user.name)}
        </span>
      ))}
      {extra > 0 && <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-ink/10 text-xs font-bold text-ink/70">+{extra}</span>}
    </div>
  );
}
