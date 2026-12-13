import { env } from './config/env.js';
import { app } from './app.js';
import { pool } from './db/pool.js';
import { attachRealtime } from './realtime/server.js';

const server = app.listen(env.PORT, () => {
  console.log(`🚀 API listening on http://localhost:${env.PORT}  (${env.NODE_ENV})`);
});
const realtime = attachRealtime(server);

const shutdown = async () => {
  await realtime.close();                        // save every open notes document first
  server.close(() => pool.end().then(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
