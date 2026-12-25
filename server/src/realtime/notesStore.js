// The ONE place that reads and writes a booking's notes document. Every writer (a live room saving, a REST PATCH,
// a room being opened, on any API instance) takes the same per-booking database lock first and MERGES with what is
// stored. That is what makes it impossible for one writer to overwrite another's text.
import * as Y from 'yjs';

export const MAX_NOTES_LENGTH = 2000;          // same limit as the REST API

/**
 * Held until the surrounding transaction ends. It works across API instances because PostgreSQL owns it.
 * LOCK ORDER: take this BEFORE any row lock on the booking, everywhere, so two writers can never deadlock.
 */
export const lockNotes = (db, bookingId) =>
  db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [`notes:${bookingId}`]);

/**
 * A booking that already has plain-text notes (created through REST) gets a Yjs document built from them.
 * A FIXED client id makes seeding the same text identical everywhere, so it can never double the text.
 */
function seedUpdate(text) {
  const seed = new Y.Doc();
  seed.clientID = 1;
  seed.getText('notes').insert(0, text);
  return Y.encodeStateAsUpdate(seed);
}

export async function upsertState(db, tenantId, bookingId, doc) {
  await db.query(
    `INSERT INTO booking_note_docs (booking_id, tenant_id, state) VALUES ($1, $2, $3)
     ON CONFLICT (booking_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
    [bookingId, tenantId, Buffer.from(Y.encodeStateAsUpdate(doc))]);
}

export async function readState(db, bookingId) {
  const { rows } = await db.query('SELECT state FROM booking_note_docs WHERE booking_id = $1', [bookingId]);
  return rows[0] ? new Uint8Array(rows[0].state) : null;
}

/** Stored state, creating (and persisting) it from bookings.notes the first time. null = no such booking. Needs the lock. */
export async function loadOrSeed(db, tenantId, bookingId) {
  const booking = await db.query('SELECT notes FROM bookings WHERE id = $1', [bookingId]);   // RLS: other tenants' bookings don't exist here
  if (!booking.rowCount) return null;
  const stored = await readState(db, bookingId);
  if (stored) return stored;
  const seed = seedUpdate(booking.rows[0].notes.slice(0, MAX_NOTES_LENGTH));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, seed);
  await upsertState(db, tenantId, bookingId, doc);
  doc.destroy();
  return seed;
}

const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;

/** Change `text` into `next` touching as little as possible: keep the common start and end. */
export function applyMinimalDiff(text, next) {
  const current = text.toString();
  if (current === next) return;
  const max = Math.min(current.length, next.length);
  let start = 0;
  while (start < max && current[start] === next[start]) start += 1;
  let end = 0;
  while (end < max - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  // Never cut an emoji (a surrogate pair) in half.
  if (start > 0 && isHighSurrogate(current.charCodeAt(start - 1))) start -= 1;
  if (end > 0 && isHighSurrogate(current.charCodeAt(current.length - end - 1))) end -= 1;
  const remove = current.length - start - end;
  const insert = next.slice(start, next.length - end);
  if (remove) text.delete(start, remove);
  if (insert) text.insert(start, insert);
}

/**
 * A REST request wants the notes to read `next`. Express that as an EDIT of the stored document, so typing that has
 * not been saved yet is merged with it instead of being thrown away. Writes both the document and bookings.notes
 * inside the caller's transaction and returns the Yjs update to hand to live editors. Needs the lock.
 */
export async function applyRestNotes(db, tenantId, bookingId, next) {
  const stored = await loadOrSeed(db, tenantId, bookingId);
  if (!stored) return null;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, stored);
  const before = Y.encodeStateVector(doc);
  doc.transact(() => applyMinimalDiff(doc.getText('notes'), next));
  const update = Y.encodeStateAsUpdate(doc, before);
  await upsertState(db, tenantId, bookingId, doc);
  await db.query('UPDATE bookings SET notes = $1 WHERE id = $2', [doc.getText('notes').toString(), bookingId]);
  doc.destroy();
  return update;
}
