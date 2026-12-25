import rateLimit, { MemoryStore } from 'express-rate-limit';
import { redis } from '../cache/index.js';
import { HttpError } from '../lib/httpError.js';

// INCR and set the expiry in ONE step, so a crash can never leave a counter that lives forever.
const HIT = `
  local n = redis.call('INCR', KEYS[1])
  if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  return { n, redis.call('PTTL', KEYS[1]) }`;

/**
 * Counters shared by every API instance through Redis. If Redis is unreachable each instance counts in its own memory:
 * requests keep flowing (the same "Redis is never required" rule as the cache) and there is still a limit per instance.
 */
export function createSharedStore({ prefix, manager = redis }) {
  const local = new MemoryStore();
  let windowMs = 60_000;
  return {
    localKeys: false,
    init(options) { windowMs = options.windowMs; local.init(options); },
    async increment(key) {
      try {
        const [hits, ttl] = await manager.run((c) => c.eval(HIT, 1, prefix + key, windowMs));
        return { totalHits: hits, resetTime: new Date(Date.now() + Math.max(ttl, 0)) };
      } catch {
        return local.increment(key);
      }
    },
    async decrement(key) {
      try { await manager.run((c) => c.decr(prefix + key)); } catch { await local.decrement(key); }
    },
    async resetKey(key) {
      await local.resetKey(key);
      try { await manager.run((c) => c.del(prefix + key)); } catch { /* Redis down: its counter expires on its own */ }
    },
    shutdown() { local.shutdown(); },
  };
}

export function createLimiter({ name, windowMs, limit, key, message, manager }) {
  return rateLimit({
    windowMs, limit,
    standardHeaders: true, legacyHeaders: false,
    store: createSharedStore({ prefix: `slotwise:v1:rl:${name}:`, manager }),
    ...(key && { keyGenerator: key }),
    handler: (_req, _res, next) => next(new HttpError(429, message)),
  });
}
