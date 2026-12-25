import Redis from 'ioredis';

/** Thrown for ANY reason the cache can't be used right now. Callers treat it as "go to the database". */
export class CacheUnavailable extends Error {
  constructor(reason) {
    super(`cache unavailable: ${reason}`);
    this.reason = reason;
  }
}

/**
 * A Redis connection that can never take the app down with it.
 *
 *  - Commands FAIL FAST when Redis is unreachable (no offline queue, 150 ms command timeout), so a dead Redis
 *    costs a request a few milliseconds, not seconds of waiting.
 *  - A circuit breaker: after 3 consecutive failures the cache is skipped entirely for 5 s, then one request probes it again.
 *  - It reconnects forever with backoff, and runs "on ready" hooks BEFORE serving traffic again (used to remove cache
 *    entries that were invalidated while Redis was unreachable).
 *  - `url` undefined = caching disabled on purpose; everything still works.
 */
export function createRedisManager({
  url, commandTimeoutMs = 150, breakerFailures = 3, breakerOpenMs = 5000, log = console,
} = {}) {
  let client = null;
  let recovering = false;
  let forcedOutage = false;                       // test hook: behave as if Redis were unreachable
  let breakerOpenUntil = 0;
  let failures = 0;
  let announced = null;
  const hooks = [];
  const info = { lastError: null, downSince: null, lastRecoveredAt: null, connects: 0 };

  const announce = (state, detail) => {           // log each STATE CHANGE once, not every failed reconnect
    if (announced === state) return;
    announced = state;
    log[state === 'up' ? 'info' : 'warn'](`[cache] redis ${state}${detail ? `: ${detail}` : ''}`);
  };

  if (url) {
    client = new Redis(url, {
      enableOfflineQueue: false,                  // when disconnected, commands reject immediately instead of piling up
      maxRetriesPerRequest: 1,
      connectTimeout: 1000,
      commandTimeout: commandTimeoutMs,
      retryStrategy: (attempt) => Math.min(attempt * 200, 2000),   // 0.2 s, 0.4 s ... capped at 2 s, never gives up
    });
    client.on('error', (err) => {
      info.lastError = err.message;
      info.downSince ??= new Date();
      announce('down', err.message || 'connection error');
    });
    client.on('ready', async () => {
      info.connects += 1;
      recovering = true;
      try { for (const hook of hooks) await hook(client); } catch (err) { log.error('[cache] recovery hook failed:', err.message); }
      recovering = false;
      failures = 0;
      breakerOpenUntil = 0;
      info.downSince = null;
      info.lastRecoveredAt = new Date();
      announce('up');
    });
  }

  const status = () => {
    if (!url) return 'disabled';
    if (forcedOutage || recovering || client.status !== 'ready' || Date.now() < breakerOpenUntil) return 'down';
    return 'up';
  };

  /** Run a Redis operation, or throw CacheUnavailable. Never lets a Redis problem escape as anything else. */
  async function run(fn) {
    if (!url) throw new CacheUnavailable('disabled');
    if (forcedOutage) throw new CacheUnavailable('simulated outage');
    if (recovering) throw new CacheUnavailable('recovering');
    if (client.status !== 'ready') throw new CacheUnavailable(client.status);
    if (Date.now() < breakerOpenUntil) throw new CacheUnavailable('circuit open');
    try {
      const result = await fn(client);
      failures = 0;
      return result;
    } catch (err) {
      failures += 1;
      info.lastError = err.message;
      if (failures >= breakerFailures) {
        breakerOpenUntil = Date.now() + breakerOpenMs;
        announce('degraded', `${failures} failures in a row; skipping the cache for ${breakerOpenMs / 1000}s`);
      }
      throw new CacheUnavailable(err.message);
    }
  }

  return {
    run,
    status,
    onReady: (hook) => hooks.push(hook),
    defineCommand: (name, definition) => client?.defineCommand(name, definition),
    snapshot() {
      let target = null;
      if (url) { const u = new URL(url); target = `${u.hostname}:${u.port || 6379}`; }   // never expose credentials
      return { status: status(), target, lastError: info.lastError, downSince: info.downSince?.toISOString() ?? null, lastRecoveredAt: info.lastRecoveredAt?.toISOString() ?? null };
    },
    simulateOutage(on) { forcedOutage = Boolean(on); },     // for tests
    close: () => client?.disconnect(),
  };
}
