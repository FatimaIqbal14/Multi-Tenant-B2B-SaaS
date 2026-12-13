import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as Y from 'yjs';
import { afterEach, expect, test } from 'vitest';
import { createWebsocketProvider } from '../src/lib/useCollabNotes.js';

const original = globalThis.WebSocket;
afterEach(() => { globalThis.WebSocket = original; });

test('the real provider connects to /ws/notes/<booking id> on the page’s own host and understands the server’s "saved" message', () => {
  const urls = [];
  globalThis.WebSocket = class { constructor(url) { urls.push(url); this.readyState = 0; } send() {} close() {} };

  const doc = new Y.Doc();
  const provider = createWebsocketProvider({ doc, bookingId: 'booking-123' });
  expect(urls[0]).toBe(`ws://${window.location.host}/ws/notes/booking-123`);   // same origin: the cookie goes along, no CORS

  const received = [];
  provider.on('saved', (stateVector) => received.push(stateVector));
  doc.getText('notes').insert(0, 'hi');
  const stateVector = Y.encodeStateVector(doc);

  const encoder = encoding.createEncoder();                       // exactly what server/src/realtime/rooms.js sends
  encoding.writeVarUint(encoder, 5);
  encoding.writeVarUint8Array(encoder, stateVector);
  const decoder = decoding.createDecoder(encoding.toUint8Array(encoder));
  decoding.readVarUint(decoder);                                  // the provider has already read the message type
  provider.messageHandlers[5](encoding.createEncoder(), decoder, provider);

  expect(received).toEqual([stateVector]);
  provider.destroy();
});
