import { env } from './config/env.js';
import { app } from './app.js';
import { pool } from './db/pool.js';
import { attachRealtime } from './realtime/server.js';
import { redis } from './cache/index.js';
import { logger } from './ops/logger.js';
import { startDraining } from './ops/health.js';

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, mode: env.NODE_ENV }, 'API listening');
});
const realtime = attachRealtime(server);

let stopping = false;
const shutdown = async (signal) => {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  startDraining();                               // /ready answers 503 from now on, so load balancers stop sending traffic
  const forced = setTimeout(() => process.exit(1), 10_000);
  forced.unref();
  try {
    await realtime.close();                      // save every open notes document first
    server.close(() => pool.end().then(() => { redis.close(); process.exit(0); }));
    server.closeIdleConnections();
  } catch (err) {
    logger.error({ err }, 'shutdown failed');
    process.exit(1);
  }
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
