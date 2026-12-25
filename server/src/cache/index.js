import { logger } from '../ops/logger.js';
import { env } from '../config/env.js';
import { loadSettings } from '../settings/store.js';
import { createRedisManager } from './redis.js';
import { createSettingsCache } from './settingsCache.js';

// One shared Redis connection and one settings cache per API process.
export const redis = createRedisManager({
  url: env.REDIS_URL,
  log: {
    info: (message) => logger.info(message),
    warn: (message) => logger.warn(message),
    error: (message, detail) => logger.error({ err: detail }, message),
  },
});
export const settingsCache = createSettingsCache({ redis, load: loadSettings, ttlSeconds: env.SETTINGS_CACHE_TTL_SECONDS });
