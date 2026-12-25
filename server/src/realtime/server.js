import { WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { env } from '../config/env.js';
import { withTenant } from '../db/pool.js';
import { COOKIE } from '../middleware/auth.js';
import { logger } from '../ops/logger.js';
import {
  MSG_AWARENESS, MSG_SYNC, RoomNotFoundError, closeAllRooms, closeRoomIfIdle, openRoom,
} from './rooms.js';

const NOTES_PATH = /^\/ws\/notes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const MAX_CONNECTIONS_PER_USER = 10;             // browser tabs + devices
const HEARTBEAT_MS = 30000;
const COLORS = ['#E8590C', '#2F9E44', '#1971C2', '#9C36B5', '#C2255C', '#0B7285', '#F08C00', '#5F3DC4'];

const colorFor = (userId) => COLORS[[...userId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const connectionsPerUser = new Map();

function reject(socket, status, text) {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * Browsers always send Origin on a WebSocket handshake and WebSockets are NOT covered by CORS, so we check it
 * ourselves (cross-site WebSocket hijacking). The app origin and its subdomains (acme.localhost) are allowed.
 */
function originAllowed(origin) {
  if (!origin) return true;                      // not a browser; it still needs a valid session cookie
  try {
    const o = new URL(origin);
    const app = new URL(env.CLIENT_ORIGIN);
    if (o.protocol !== app.protocol || o.port !== app.port) return false;
    if (env.NODE_ENV !== 'production') return true;             // dev: also http://192.168.x.x:5173 (Vite's "Network" URL)
    return o.hostname === app.hostname || o.hostname.endsWith(`.${app.hostname}`);
  } catch {
    return false;
  }
}

function readSession(req) {
  const raw = req.headers.cookie ?? '';
  const token = raw.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!token) return null;
  try {
    const payload = jwt.verify(decodeURIComponent(token), env.JWT_SECRET);
    return { userId: payload.sub, tenantId: payload.tid };
  } catch {
    return null;
  }
}

async function loadIdentity({ userId, tenantId }) {
  const { rows: [user] } = await withTenant(tenantId, (db) => db.query('SELECT name, is_active FROM users WHERE id = $1', [userId]));
  if (!user?.is_active) return null;
  return { id: userId, name: user.name, color: colorFor(userId) };
}

function send(ws, enc) {
  if (ws.readyState === 1) ws.send(encoding.toUint8Array(enc));
}

/**
 * A client may only speak for itself: entries that would overwrite or remove ANOTHER user's presence are dropped.
 */
function ownPresenceOnly(room, ws, update) {
  const decoder = decoding.createDecoder(update);
  const kept = [];
  const count = decoding.readVarUint(decoder);
  for (let i = 0; i < count; i += 1) {
    const clientId = decoding.readVarUint(decoder);
    const clock = decoding.readVarUint(decoder);
    const json = decoding.readVarString(decoder);
    const owner = room.awareness.getStates().get(clientId)?.user?.id;
    if (!owner || owner === ws.identity.id) kept.push([clientId, clock, json]);
  }
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, kept.length);
  for (const [clientId, clock, json] of kept) {
    encoding.writeVarUint(encoder, clientId);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, json);
  }
  return encoding.toUint8Array(encoder);
}

function onMessage(room, ws, data) {
  try {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const type = decoding.readVarUint(decoder);
    if (type === MSG_SYNC) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, MSG_SYNC);
      syncProtocol.readSyncMessage(decoder, reply, room.doc, ws);
      if (encoding.length(reply) > 1) send(ws, reply);
    } else if (type === MSG_AWARENESS) {
      const update = ownPresenceOnly(room, ws, decoding.readVarUint8Array(decoder));
      awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'bad notes message');
    ws.close(1003, 'Bad message');
  }
}

function join(room, ws) {
  room.conns.set(ws, new Set());
  clearTimeout(room.idleTimer);

  const hello = encoding.createEncoder();                       // sync step 1: "here is what I have; send me what I'm missing"
  encoding.writeVarUint(hello, MSG_SYNC);
  syncProtocol.writeSyncStep1(hello, room.doc);
  send(ws, hello);

  const states = [...room.awareness.getStates().keys()];        // who is already here
  if (states.length) {
    const who = encoding.createEncoder();
    encoding.writeVarUint(who, MSG_AWARENESS);
    encoding.writeVarUint8Array(who, awarenessProtocol.encodeAwarenessUpdate(room.awareness, states));
    send(ws, who);
  }
}

function leave(room, ws) {
  const controlled = room.conns.get(ws);
  room.conns.delete(ws);
  if (controlled?.size) awarenessProtocol.removeAwarenessStates(room.awareness, [...controlled], 'left');   // tell others they left
  closeRoomIfIdle(room);
}

function onConnection(ws, session, identity, bookingId) {
  ws.identity = identity;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let room = null;
  const queue = [];                              // messages that arrive while the room is still loading
  ws.on('message', (data, isBinary) => {
    if (!isBinary) return;
    const bytes = Array.isArray(data) ? Buffer.concat(data) : data;
    if (room) onMessage(room, ws, bytes); else queue.push(bytes);
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    connectionsPerUser.set(identity.id, (connectionsPerUser.get(identity.id) ?? 1) - 1);
    if (room) leave(room, ws);
  });

  openRoom(session.tenantId, bookingId)
    .then((opened) => {
      if (ws.readyState !== 1) { closeRoomIfIdle(opened); return; }
      room = opened;
      join(room, ws);
      queue.splice(0).forEach((m) => onMessage(room, ws, m));
    })
    .catch((err) => {
      if (err instanceof RoomNotFoundError) ws.close(4404, 'Booking not found');   // 4404: client must not retry
      else { logger.error({ err: err.message }, 'opening notes failed'); ws.close(4500, 'Try again later'); }
    });
}

async function onUpgrade(wss, req, socket, head) {
  const match = NOTES_PATH.exec(new URL(req.url, 'http://localhost').pathname);
  if (!match) return reject(socket, 404, 'Not Found');
  if (!originAllowed(req.headers.origin)) return reject(socket, 403, 'Forbidden');

  const session = readSession(req);
  const identity = session && await loadIdentity(session);
  if (!identity) return reject(socket, 401, 'Unauthorized');
  if ((connectionsPerUser.get(identity.id) ?? 0) >= MAX_CONNECTIONS_PER_USER) return reject(socket, 429, 'Too Many Connections');

  connectionsPerUser.set(identity.id, (connectionsPerUser.get(identity.id) ?? 0) + 1);
  wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, session, identity, match[1]));
}

/** Attach the real-time endpoint (ws://host/ws/notes/:bookingId) to the HTTP server. */
export function attachRealtime(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  httpServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    onUpgrade(wss, req, socket, head).catch((err) => {
      logger.error({ err: err.message }, 'websocket upgrade failed');
      reject(socket, 500, 'Server Error');
    });
  });

  // Detect silently dead connections (laptop lid closed, Wi-Fi dropped): no pong within a cycle = terminate.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    wss,
    async close() {
      clearInterval(heartbeat);
      await closeAllRooms();
      wss.close();
    },
  };
}
