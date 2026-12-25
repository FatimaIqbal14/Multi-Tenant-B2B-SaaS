// Redis Pub/Sub between API instances: one channel per booking that has a live room here.
// Like the cache, it is never required. Without Redis each instance serves its own editors, and their work still
// converges through PostgreSQL (every save merges with the stored document).
import Redis from 'ioredis';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { env } from '../config/env.js';
import { redis } from '../cache/index.js';
import { logger } from '../ops/logger.js';

export const BUS = { UPDATE: 1, AWARENESS: 2, HELLO: 3, DELETED: 4 };

const channelOf = (key) => `slotwise:v1:room:${key}`;
const handlers = new Map();                    // channel -> (type, payload) => void
const reconnectHooks = [];
let subscriber = null;
let lostConnection = false;

function connect() {
  if (subscriber || !env.REDIS_URL) return subscriber;
  subscriber = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,                // subscriptions wait for the connection instead of failing
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
  });
  subscriber.on('error', () => {});            // the cache manager already logs Redis going down and coming back
  subscriber.on('close', () => { lostConnection = true; });
  subscriber.on('ready', () => {
    if (!lostConnection) return;
    lostConnection = false;
    catchUp().catch((err) => logger.warn({ err: err.message }, 'room catch-up failed'));
  });
  subscriber.on('messageBuffer', (channelBuffer, message) => {
    const handler = handlers.get(channelBuffer.toString());
    if (!handler) return;
    try {
      const decoder = decoding.createDecoder(new Uint8Array(message));
      const sender = decoding.readVarString(decoder);
      if (sender === env.INSTANCE_ID) return;  // our own message coming back
      const type = decoding.readVarUint(decoder);
      handler(type, decoding.readVarUint8Array(decoder));
    } catch (err) {
      logger.warn({ err: err.message }, 'ignored a malformed room message');
    }
  });
  return subscriber;
}

/**
 * After an outage: be subscribed again AND be able to publish (a separate connection that recovers on its own
 * schedule) before asking the other instances what was missed. Asking any earlier would be silently lost.
 */
async function catchUp() {
  const client = subscriber;
  if (handlers.size) await client.subscribe(...handlers.keys());
  for (let i = 0; i < 120 && subscriber === client && redis.status() !== 'up'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (subscriber === client) reconnectHooks.forEach((hook) => hook());
}

export async function publish(key, type, payload = new Uint8Array()) {
  const encoder = encoding.createEncoder();
  encoding.writeVarString(encoder, env.INSTANCE_ID);
  encoding.writeVarUint(encoder, type);
  encoding.writeVarUint8Array(encoder, payload);
  const message = Buffer.from(encoding.toUint8Array(encoder));
  try { await redis.run((c) => c.publish(channelOf(key), message)); } catch { /* Redis down: peers catch up later */ }
}

/** Resolves once Redis confirms the subscription, or after 300 ms so a dead Redis never delays opening a document. */
export async function subscribe(key, handler) {
  const client = connect();
  if (!client) return;
  handlers.set(channelOf(key), handler);
  let timer;
  await Promise.race([
    client.subscribe(channelOf(key)).catch(() => {}),
    new Promise((resolve) => { timer = setTimeout(resolve, 300); }),
  ]);
  clearTimeout(timer);
}

export function unsubscribe(key) {
  if (!handlers.delete(channelOf(key))) return;
  subscriber?.unsubscribe(channelOf(key)).catch(() => {});
}

/** Called each time Redis comes back after an outage: rooms use it to exchange whatever they missed. */
export const onReconnect = (hook) => reconnectHooks.push(hook);

export function closeBus() {
  subscriber?.disconnect();
  subscriber = null;
  lostConnection = false;
  handlers.clear();
}
