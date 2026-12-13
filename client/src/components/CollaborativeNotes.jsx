import { useEffect, useRef, useState } from 'react';
import PresenceAvatars from './PresenceAvatars.jsx';
import { useCollabNotes } from '../lib/useCollabNotes.js';
import { LOCAL, transformIndex } from '../lib/ytextBinding.js';

const MAX_LENGTH = 2000;

function typingText(peers) {
  const names = peers.filter((p) => !p.self && p.typing).map((p) => p.user.name.split(' ')[0]);
  if (names.length === 0) return '';
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more are typing…`;
}

function saveStatus({ terminal, status, hasSynced, dirty }) {
  if (terminal) return { tone: 'bad', text: 'Unavailable' };
  if (status === 'disconnected') return { tone: 'warn', text: dirty ? 'Offline: changes pending' : 'Offline' };
  if (!hasSynced) return { tone: 'muted', text: 'Connecting…' };
  if (dirty) return { tone: 'warn', text: 'Saving…' };
  return { tone: 'good', text: 'All changes saved' };
}
const TONE = { good: 'text-harbor', warn: 'text-[#7A5200]', bad: 'text-danger', muted: 'text-ink/60' };

/**
 * Live, multi-user notes for one booking. A plain <textarea> kept in sync with a Yjs CRDT:
 * remote edits are merged into the box while your caret stays where it was.
 */
export default function CollaborativeNotes({ bookingId, me, createProvider, onUnsyncedChange }) {
  const collab = useCollabNotes({ bookingId, me, createProvider });
  const textarea = useRef(null);
  const [length, setLength] = useState(0);
  const { ytext, unsynced } = collab;

  // Bind the CRDT to the textarea.
  useEffect(() => {
    const el = textarea.current;
    if (!el || !ytext) return undefined;
    el.value = ytext.toString();
    setLength(ytext.length);
    const observer = (event, transaction) => {
      setLength(ytext.length);
      if (transaction.origin === LOCAL) return;                    // my own typing: the box already shows it
      const { selectionStart: start, selectionEnd: end } = el;
      el.value = ytext.toString();                                 // someone else's edit (or the server's)
      if (document.activeElement === el) el.setSelectionRange(transformIndex(start, event.delta), transformIndex(end, event.delta));
    };
    ytext.observe(observer);
    return () => ytext.unobserve(observer);
  }, [ytext]);

  useEffect(() => { onUnsyncedChange?.(unsynced); }, [unsynced, onUnsyncedChange]);

  // Never lose offline work to an accidental tab close.
  useEffect(() => {
    if (!unsynced) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsynced]);

  const status = saveStatus(collab);
  const typing = typingText(collab.peers);
  const disconnected = collab.status === 'disconnected' && !collab.terminal;

  return (
    <section aria-labelledby={`notes-${bookingId}`} className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={`notes-${bookingId}`} className="font-semibold">Notes</h3>
        <div className="flex items-center gap-3">
          <PresenceAvatars peers={collab.peers} />
          <span role="status" aria-live="polite" data-testid="save-status" className={`text-xs font-semibold ${TONE[status.tone]}`}>{status.text}</span>
        </div>
      </div>

      {collab.terminal && (
        <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-danger">
          This booking was deleted, or you no longer have access to it. Live notes are closed.
        </p>
      )}
      {disconnected && (
        <div role="status" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-signal/50 bg-signal/15 p-3 text-sm">
          <span>
            <strong>Live connection lost.</strong> Reconnecting automatically.
            {collab.hasSynced ? ' You can keep typing: your edits stay here and sync when it’s back.' : ''}
          </span>
          <button type="button" onClick={collab.retry} className="link text-sm">Retry now</button>
        </div>
      )}

      <textarea
        ref={textarea}
        aria-label="Booking notes"
        rows={6}
        maxLength={MAX_LENGTH}
        disabled={!collab.hasSynced || Boolean(collab.terminal)}
        placeholder={collab.hasSynced ? 'Write notes together with your team…' : 'Connecting to live notes…'}
        onChange={(e) => collab.edit(e.target.value)}
        className="input mt-3 resize-y leading-relaxed disabled:bg-mist disabled:text-ink/50"
      />
      <div className="mt-1.5 flex min-h-[20px] items-center justify-between gap-3 text-xs text-ink/60">
        <span aria-live="polite" data-testid="typing-indicator" className="italic">{typing}</span>
        <span>{length}/{MAX_LENGTH}</span>
      </div>
      <p className="mt-1 text-xs text-ink/50">Everyone in your organization can edit notes together. Changes save automatically.</p>
    </section>
  );
}
