import { useCallback, useEffect, useState } from 'react';
import * as Y from 'yjs';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';
import { api } from './api.js';
import { LOCAL, applyTextDiff } from './ytextBinding.js';

const MSG_SAVED = 5;               // server -> client: "everything up to this state vector is saved in the database"
const TYPING_MS = 1500;            // "typing" turns itself off after this much silence
const FAILURES_BEFORE_CHECK = 3;   // after this many failed (re)connects, ask the REST API why

/** The real transport: y-websocket through the Vite/Nginx proxy at /ws/notes/:bookingId. It reconnects by itself with backoff. */
export function createWebsocketProvider({ doc, bookingId }) {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const provider = new WebsocketProvider(`${scheme}://${window.location.host}/ws/notes`, bookingId, doc, { maxBackoffTime: 5000 });
  provider.messageHandlers[MSG_SAVED] = (_encoder, decoder, p) => p.emit('saved', [decoding.readVarUint8Array(decoder)]);
  return provider;
}

const clockOf = (doc) => Y.decodeStateVector(Y.encodeStateVector(doc)).get(doc.clientID) ?? 0;

/**
 * Real-time notes for one booking.
 *  - `ytext`   : the shared text (a CRDT: concurrent edits merge, nothing is ever overwritten)
 *  - `peers`   : who is here now (one entry per person, even with several tabs) and whether they are typing
 *  - `status`  : connecting | connected | disconnected  (the provider reconnects automatically)
 *  - `dirty`   : I have edits the server has not confirmed as saved yet
 *  - `terminal`: a close code the client must not retry (4404 = booking deleted / no access)
 * `createProvider` is injectable so tests can swap the network for an in-memory one.
 */
export function useCollabNotes({ bookingId, me, createProvider = createWebsocketProvider }) {
  const [handle, setHandle] = useState(null);
  const [conn, setConn] = useState({ status: 'connecting', synced: false, hasSynced: false, dirty: false, terminal: null });
  const [peers, setPeers] = useState([]);

  useEffect(() => {
    const doc = new Y.Doc();
    const ytext = doc.getText('notes');
    const provider = createProvider({ doc, bookingId });
    const { awareness } = provider;
    let typingTimer;
    let failures = 0;

    awareness.setLocalState({ user: me, typing: false });          // the server re-stamps this for everyone else

    const onStatus = ({ status }) => {
      if (status === 'connected') failures = 0;
      setConn((c) => ({ ...c, status }));
    };
    const onSync = (synced) => setConn((c) => ({ ...c, synced, hasSynced: c.hasSynced || synced }));
    const onClosed = ({ code }) => setConn((c) => ({ ...c, terminal: code }));
    const onConnectionClose = () => {
      failures += 1;
      if (failures === FAILURES_BEFORE_CHECK) {
        // Repeated failures: is it the network, an expired session (401 -> sign-in), or a deleted booking (404)?
        api.getBooking(bookingId).catch((err) => { if (err.status === 404) setConn((c) => ({ ...c, terminal: 4404 })); });
      }
    };
    const onSaved = (stateVector) => {
      const savedClock = Y.decodeStateVector(stateVector).get(doc.clientID) ?? 0;
      if (savedClock >= clockOf(doc)) setConn((c) => ({ ...c, dirty: false }));   // the server has MY latest change
    };
    const onUpdate = (_update, origin) => { if (origin === LOCAL) setConn((c) => ({ ...c, dirty: true })); };

    const computePeers = () => {
      const byUser = new Map();                                    // one avatar per person, even with two tabs open
      awareness.getStates().forEach((state, clientId) => {
        if (!state.user) return;
        const self = clientId === doc.clientID;
        const existing = byUser.get(state.user.id);
        if (existing) { existing.typing ||= Boolean(state.typing); existing.self ||= self; return; }
        byUser.set(state.user.id, { user: state.user, typing: Boolean(state.typing), self });
      });
      setPeers([...byUser.values()].sort((a, b) => Number(b.self) - Number(a.self) || a.user.name.localeCompare(b.user.name)));
    };

    provider.on('status', onStatus);
    provider.on('sync', onSync);
    provider.on('closed', onClosed);
    provider.on('connection-close', onConnectionClose);
    provider.on('saved', onSaved);
    doc.on('update', onUpdate);
    awareness.on('change', computePeers);
    if (provider.synced) onSync(true);
    computePeers();

    const markTyping = () => {
      awareness.setLocalStateField('typing', true);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => awareness.setLocalStateField('typing', false), TYPING_MS);
    };
    setHandle({ ytext, provider, markTyping });

    return () => {
      clearTimeout(typingTimer);
      provider.destroy();
      doc.destroy();
      setHandle(null);
    };
    // `me` is intentionally not a dependency: one connection per booking, the identity is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId, createProvider]);

  const edit = useCallback((value) => {
    if (!handle) return;
    if (applyTextDiff(handle.ytext, value, LOCAL)) handle.markTyping();
  }, [handle]);

  return {
    ytext: handle?.ytext ?? null,
    peers,
    ...conn,
    unsynced: conn.dirty && conn.status !== 'connected',          // edits that exist only on this screen right now
    edit,
    retry: () => handle?.provider.connect(),
  };
}
