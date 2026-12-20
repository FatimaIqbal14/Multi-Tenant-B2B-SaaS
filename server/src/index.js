import { env } from './config/env.js';
import { app } from './app.js';
import { pool } from './db/pool.js';
import { attachRealtime } from './realtime/server.js';
import { cacheClose, initCache } from './cache/redis.js';

initCache(env.REDIS_URL);
if (!env.REDIS_URL) console.log('[cache] REDIS_URL not set: settings are read straight from PostgreSQL');

const server = app.listen(env.PORT, () => {
  console.log(`🚀 API listening on http://localhost:${env.PORT}  (${env.NODE_ENV})`);
});
const realtime = attachRealtime(server);

const shutdown = async () => {
  await realtime.close();                        // save every open notes document first
  server.close(() => Promise.all([pool.end(), cacheClose()]).then(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
