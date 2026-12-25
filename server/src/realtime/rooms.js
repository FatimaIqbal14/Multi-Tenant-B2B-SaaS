import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { withTenant } from '../db/pool.js';
import { logger } from '../ops/logger.js';
import { BUS, closeBus, onReconnect, publish, subscribe, unsubscribe } from './bus.js';
import { MAX_NOTES_LENGTH, loadOrSeed, lockNotes, readState, upsertState } from './notesStore.js';

// Wire protocol = the standard y-websocket one (sync 0, awareness 1) plus one custom message:
export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_SAVED = 5;                    // server -> clients: "everything up to this state vector is in the database"

const SAVE_DEBOUNCE_MS = 800;                  // save shortly after typing pauses...
const SAVE_MAX_WAIT_MS = 4000;                 // ...but never wait longer than this while someone keeps typing
const IDLE_ROOM_MS = 15000;                    // a room nobody joined is dropped after this

const live = new Map();                        // "tenant:booking" -> Room (registered as soon as loading starts)
const opening = new Map();                     // rooms being loaded (so concurrent joins share one load)
const flushing = new Map();                    // rooms being saved on the way out (a re-open waits for these)
const keyOf = (tenantId, bookingId) => `${tenantId}:${bookingId}`;

export class RoomNotFoundError extends Error {}

class Room {
  constructor(tenantId, bookingId, key) {
    this.tenantId = tenantId;
    this.bookingId = bookingId;
    this.key = key;
    this.doc = new Y.Doc();
    this.text = this.doc.getText('notes');
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null);          // the server itself is not a participant
    this.conns = new Map();                      // ws -> Set<awareness client ids it controls>
    this.dirty = false;
    this.closed = false;
    this.saveTimer = null;
    this.firstDirtyAt = 0;
    this.saveChain = Promise.resolve();
    this.idleTimer = null;
    this.attachListeners();
  }

  attachListeners() {
    // `origin` says where a change came from: a socket (typed here), 'peer' (another instance), 'rest', 'db' or 'clamp'.
    // Only changes made HERE are published and saved; the others are already someone else's job or already stored.
    this.doc.on('update', (update, origin) => {
      if (this.conns.has(origin) || origin === 'clamp') {
        publish(this.key, BUS.UPDATE, update);
        this.scheduleSave();
      }
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      this.broadcast(encoding.toUint8Array(enc));
    });

    // Server-side size cap. Deleting the excess is itself a CRDT operation, so every client converges on it.
    this.text.observe(() => {
      if (this.text.length > MAX_NOTES_LENGTH) {
        this.doc.transact(() => this.text.delete(MAX_NOTES_LENGTH, this.text.length - MAX_NOTES_LENGTH), 'clamp');
      }
    });

    this.awareness.on('update', ({ added, updated, removed }, origin) => {
      const controlled = this.conns.get(origin);
      if (controlled) {                                           // the update came from one of our sockets
        added.forEach((id) => controlled.add(id));
        removed.forEach((id) => controlled.delete(id));
        // Never trust the identity a client claims: stamp the one proven by its session.
        for (const id of [...added, ...updated]) {
          const state = this.awareness.getStates().get(id);
          if (state) state.user = origin.identity;
        }
      }
      const changed = [...added, ...updated, ...removed];
      const encoded = awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed);
      if (controlled || origin === 'left') publish(this.key, BUS.AWARENESS, encoded);
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, encoded);
      this.broadcast(encoding.toUint8Array(enc));
    });
  }

  /** A message from the same booking's room on another instance. */
  onPeer(type, payload) {
    if (this.closed) return;
    if (type === BUS.UPDATE) {
      Y.applyUpdate(this.doc, payload, 'peer');
    } else if (type === BUS.AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, payload, 'peer');   // the sending instance already stamped identities
    } else if (type === BUS.HELLO) {
      // "Here is what I have": send back what the peer is missing, plus who is editing here.
      const decoder = decoding.createDecoder(payload);
      const wantsReply = decoding.readVarUint(decoder) === 1;
      publish(this.key, BUS.UPDATE, Y.encodeStateAsUpdate(this.doc, decoding.readVarUint8Array(decoder)));
      const mine = [...this.conns.values()].flatMap((ids) => [...ids]);
      if (mine.length) publish(this.key, BUS.AWARENESS, awarenessProtocol.encodeAwarenessUpdate(this.awareness, mine));
      if (wantsReply) this.hello(false);
    } else if (type === BUS.DELETED) {
      destroyDeleted(this);
    }
  }

  hello(wantsReply) {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, wantsReply ? 1 : 0);
    encoding.writeVarUint8Array(enc, Y.encodeStateVector(this.doc));
    publish(this.key, BUS.HELLO, encoding.toUint8Array(enc));
  }

  broadcast(bytes) {
    for (const ws of this.conns.keys()) if (ws.readyState === 1) ws.send(bytes);
  }

  scheduleSave() {
    const now = Date.now();
    this.dirty = true;
    if (!this.firstDirtyAt) this.firstDirtyAt = now;
    clearTimeout(this.saveTimer);
    const wait = Math.max(0, Math.min(SAVE_DEBOUNCE_MS, this.firstDirtyAt + SAVE_MAX_WAIT_MS - now));
    this.saveTimer = setTimeout(() => this.persist().catch((e) => logger.error({ bookingId: this.bookingId, err: e.message }, 'notes save failed')), wait);
  }

  /**
   * Merge with what is stored, then write the CRDT state and the plain-text snapshot, all in one locked transaction.
   * Saves never overlap: within this process through the chain, across instances through the database lock.
   */
  persist() {
    clearTimeout(this.saveTimer);
    this.firstDirtyAt = 0;
    this.dirty = false;
    const run = async () => {
      let stateVector;
      try {
        await withTenant(this.tenantId, async (db) => {
          await lockNotes(db, this.bookingId);
          const stored = await readState(db, this.bookingId);
          if (stored) Y.applyUpdate(this.doc, stored, 'db');       // REST edits and other instances' saves join the document
          stateVector = Y.encodeStateVector(this.doc);
          const notes = this.text.toString();
          await upsertState(db, this.tenantId, this.bookingId, this.doc);
          await db.query('UPDATE bookings SET notes = $1 WHERE id = $2', [notes, this.bookingId]);
        });
      } catch (err) {
        if (err.code === '23503') return;          // the booking was deleted meanwhile: nothing to save
        this.dirty = true;                         // try again on the next change
        throw err;
      }
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SAVED);
      encoding.writeVarUint8Array(enc, stateVector);
      this.broadcast(encoding.toUint8Array(enc));
    };
    this.saveChain = this.saveChain.then(run, run);
    return this.saveChain;
  }
}

async function createRoom(tenantId, bookingId, key) {
  await flushing.get(key);                         // a previous room for this booking may still be writing

  const room = new Room(tenantId, bookingId, key);
  live.set(key, room);                             // registered BEFORE loading, so no REST or peer edit can slip past
  try {
    await subscribe(key, (type, payload) => room.onPeer(type, payload));
    const state = await withTenant(tenantId, async (db) => {
      await lockNotes(db, bookingId);
      return loadOrSeed(db, tenantId, bookingId);
    });
    if (!state || room.closed) throw new RoomNotFoundError();
    Y.applyUpdate(room.doc, state, 'db');
  } catch (err) {
    discard(room);
    throw err;
  }
  room.hello(true);                                // another instance may hold newer, unsaved text
  room.idleTimer = setTimeout(() => closeRoomIfIdle(room), IDLE_ROOM_MS);
  return room;
}

/** Free a room's memory and its subscription. */
function discard(room) {
  room.closed = true;
  clearTimeout(room.saveTimer);
  clearTimeout(room.idleTimer);
  if (live.get(room.key) === room) { live.delete(room.key); unsubscribe(room.key); }
  room.awareness.destroy();
  room.doc.destroy();
}

export function openRoom(tenantId, bookingId) {
  const key = keyOf(tenantId, bookingId);
  let pending = opening.get(key);
  if (pending) return pending;
  const existing = live.get(key);
  if (existing && !existing.closed) return Promise.resolve(existing);
  pending = createRoom(tenantId, bookingId, key).finally(() => opening.delete(key));
  opening.set(key, pending);
  return pending;
}

/** When the last participant leaves: save what is unsaved, then free the memory. */
export function closeRoomIfIdle(room) {
  if (room.closed || room.conns.size > 0) return;
  room.closed = true;
  live.delete(room.key);
  unsubscribe(room.key);
  clearTimeout(room.idleTimer);
  const done = (room.dirty ? room.persist() : room.saveChain)
    .catch((e) => logger.error({ bookingId: room.bookingId, err: e.message }, 'final notes save failed'))
    .finally(() => { discard(room); flushing.delete(room.key); });
  flushing.set(room.key, done);
}

function destroyDeleted(room) {
  for (const ws of room.conns.keys()) ws.close(4404, 'Booking deleted');
  room.conns.clear();
  discard(room);
}

/** The booking was deleted: disconnect everyone, on every instance, with 4404 (clients don't retry 4400-4499). */
export function dropRoom(tenantId, bookingId) {
  const key = keyOf(tenantId, bookingId);
  publish(key, BUS.DELETED);
  const room = live.get(key);
  if (room) destroyDeleted(room);
}

/** Notes were changed through REST (and are already stored): show the edit to live editors everywhere. */
export function shareStoredEdit(tenantId, bookingId, update) {
  const key = keyOf(tenantId, bookingId);
  const room = live.get(key);
  if (room && !room.closed) Y.applyUpdate(room.doc, update, 'rest');
  publish(key, BUS.UPDATE, update);
}

export async function closeAllRooms() {
  await Promise.all([...live.values()].map(async (room) => {
    if (room.dirty) await room.persist().catch(() => {});
    else await room.saveChain.catch(() => {});
    for (const ws of room.conns.keys()) ws.close(1001, 'Server restarting');
    discard(room);
  }));
  await Promise.all([...flushing.values()]);
  closeBus();
}

onReconnect(() => { for (const room of live.values()) room.hello(true); });

export const stats = () => ({ rooms: live.size });
