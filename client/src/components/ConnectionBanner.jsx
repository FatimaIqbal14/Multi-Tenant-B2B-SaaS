import { useOnline } from '../lib/useOnline.js';

/** App-wide strip shown while the device has no network. It disappears by itself when the connection returns. */
export default function ConnectionBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="flex items-center gap-3 bg-ink px-4 py-2.5 text-sm text-white sm:px-8">
      <span className="h-2 w-2 shrink-0 rounded-full bg-signal motion-safe:animate-pulse" aria-hidden="true" />
      <span><strong>You’re offline.</strong> Notes you type stay on this screen and sync automatically when you’re back online.</span>
    </div>
  );
}
