import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { withTenant } from '../db/pool.js';

// Wire protocol = the standard y-websocket one (sync 0, awareness 1) plus one custom message:
export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
export const MSG_SAVED = 5;                    // server -> clients: "everything up to this state vector is in the database"

export const MAX_NOTES_LENGTH = 2000;          // same limit as the REST API
const SAVE_DEBOUNCE_MS = 800;                  // save shortly after typing pauses...
const SAVE_MAX_WAIT_MS = 4000;                 // ...but never wait longer than this while someone keeps typing
const IDLE_ROOM_MS = 15000;                    // a room nobody joined is dropped after this

const live = new Map();                        // "tenant:booking" -> Room
const opening = new Map();                     // rooms being loaded (so concurrent joins share one load)
const flushing = new Map();                    // rooms being saved on the way out (a re-open waits for these)
const keyOf = (tenantId, bookingId) => `${tenantId}:${bookingId}`;

export class RoomNotFoundError extends Error {}

/**
 * Seeding: a booking that already has plain-text notes (created via the REST API) gets a Yjs document
 * built from them. A FIXED client id makes seeding idempotent: if two servers (or a restart) seed the
 * same text, Yjs sees identical operations and merges them instead of doubling the text.
 */
function seedUpdate(text) {
  const seed = new Y.Doc();
  seed.clientID = 1;
  seed.getText('notes').insert(0, text);
  return Y.encodeStateAsUpdate(seed);
}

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
  }

  /** Called AFTER the stored state is loaded, so loading itself does not broadcast or schedule a save. */
  attachListeners() {
    this.doc.on('update', (update) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      syncProtocol.writeUpdate(enc, update);
      this.broadcast(encoding.toUint8Array(enc));
      this.scheduleSave();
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
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_AWARENESS);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...added, ...updated, ...removed]));
      this.broadcast(encoding.toUint8Array(enc));
    });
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
    this.saveTimer = setTimeout(() => this.persist().catch((e) => console.error(`[notes ${this.bookingId}] save failed:`, e.message)), wait);
  }

  /** Write the CRDT state and the plain-text snapshot in one transaction, then tell everyone it is safe. Saves never overlap. */
  persist() {
    clearTimeout(this.saveTimer);
    this.firstDirtyAt = 0;
    this.dirty = false;
    const run = async () => {
      const state = Y.encodeStateAsUpdate(this.doc);
      const stateVector = Y.encodeStateVector(this.doc);
      const notes = this.text.toString();
      try {
        await withTenant(this.tenantId, async (db) => {
          await db.query(
            `INSERT INTO booking_note_docs (booking_id, tenant_id, state) VALUES ($1, $2, $3)
             ON CONFLICT (booking_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
            [this.bookingId, this.tenantId, Buffer.from(state)]);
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

  const stored = await withTenant(tenantId, async (db) => {
    const booking = await db.query('SELECT notes FROM bookings WHERE id = $1', [bookingId]);   // RLS: other tenants' bookings don't exist here
    if (!booking.rowCount) return null;
    const doc = await db.query('SELECT state FROM booking_note_docs WHERE booking_id = $1', [bookingId]);
    return { notes: booking.rows[0].notes, state: doc.rows[0]?.state ?? null };
  });
  if (!stored) throw new RoomNotFoundError();

  const room = new Room(tenantId, bookingId, key);
  if (stored.state) {
    Y.applyUpdate(room.doc, new Uint8Array(stored.state));
  } else {
    Y.applyUpdate(room.doc, seedUpdate(stored.notes.slice(0, MAX_NOTES_LENGTH)));
    await room.persist();                          // persist the seed right away so every later room loads the SAME history
  }
  room.attachListeners();
  room.idleTimer = setTimeout(() => closeRoomIfIdle(room), IDLE_ROOM_MS);
  return room;
}

export function openRoom(tenantId, bookingId) {
  const key = keyOf(tenantId, bookingId);
  const existing = live.get(key);
  if (existing && !existing.closed) return Promise.resolve(existing);
  let pending = opening.get(key);
  if (!pending) {
    pending = createRoom(tenantId, bookingId, key)
      .then((room) => { live.set(key, room); return room; })
      .finally(() => opening.delete(key));
    opening.set(key, pending);
  }
  return pending;
}

/** When the last participant leaves: save what is unsaved, then free the memory. */
export function closeRoomIfIdle(room) {
  if (room.closed || room.conns.size > 0) return;
  room.closed = true;
  live.delete(room.key);
  clearTimeout(room.idleTimer);
  const done = (room.dirty ? room.persist() : Promise.resolve())
    .catch((e) => console.error(`[notes ${room.bookingId}] final save failed:`, e.message))
    .finally(() => { room.awareness.destroy(); room.doc.destroy(); flushing.delete(room.key); });
  flushing.set(room.key, done);
}

/** The booking was deleted: disconnect everyone with 4404 (the client treats 4400-4499 as "don't retry"). */
export function dropRoom(tenantId, bookingId) {
  const room = live.get(keyOf(tenantId, bookingId));
  if (!room) return;
  room.closed = true;
  live.delete(room.key);
  clearTimeout(room.saveTimer);
  clearTimeout(room.idleTimer);
  for (const ws of room.conns.keys()) ws.close(4404, 'Booking deleted');
  room.conns.clear();
  room.awareness.destroy();
  room.doc.destroy();
}

/** Notes changed through the REST API: push the new text into the live document (or forget the stored one). */
export async function replaceNotes(tenantId, bookingId, text) {
  const room = live.get(keyOf(tenantId, bookingId));
  if (room && !room.closed) {
    room.doc.transact(() => {
      room.text.delete(0, room.text.length);
      room.text.insert(0, text);
    }, 'rest');
    return;
  }
  await withTenant(tenantId, (db) => db.query('DELETE FROM booking_note_docs WHERE booking_id = $1', [bookingId]));
}

export async function closeAllRooms() {
  await Promise.all([...live.values()].map(async (room) => {
    room.closed = true;
    live.delete(room.key);
    if (room.dirty) await room.persist().catch(() => {});
    for (const ws of room.conns.keys()) ws.close(1001, 'Server restarting');
    room.awareness.destroy();
    room.doc.destroy();
  }));
}

export const stats = () => ({ rooms: live.size });
