// Helpers for migrations that run while the application is serving traffic. See docs/MIGRATIONS.md.

const LOCK_NOT_AVAILABLE = '55P03';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run DDL that needs a brief exclusive lock. While it WAITS for that lock, every new query on the table queues behind
 * it, so it gives up after a short time and tries again rather than stalling the whole application.
 */
export async function withLockTimeout(client, sql, { timeoutMs = 500, attempts = 40, log = console.log } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await client.query(`SET lock_timeout = ${Number(timeoutMs)}`);
      return await client.query(sql);
    } catch (err) {
      if (err.code !== LOCK_NOT_AVAILABLE || attempt >= attempts) throw err;
      log(`  … table busy, retrying (${attempt}/${attempts})`);
      await sleep(Math.min(100 * attempt, 2000));
    } finally {
      await client.query('RESET lock_timeout');
    }
  }
}

/** CREATE INDEX CONCURRENTLY that survives being interrupted: a half-built (INVALID) index is removed first. */
export async function createIndexConcurrently(client, name, definition) {
  const { rows: [existing] } = await client.query(
    'SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = $1', [name]);
  if (existing?.valid) return;
  if (existing) await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
  await client.query(`CREATE INDEX CONCURRENTLY ${name} ${definition}`);
}
