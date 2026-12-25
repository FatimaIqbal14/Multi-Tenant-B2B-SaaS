import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { adminPool } from './admin.js';
import { env } from '../config/env.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

async function ensureAppRole(client) {
  const pw = client.escapeLiteral(env.APP_DB_PASSWORD);
  const { rows: [role] } = await client.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_user'");
  if (!role) {
    await client.query(`CREATE ROLE app_user WITH LOGIN PASSWORD ${pw} NOSUPERUSER NOBYPASSRLS`);
    return;
  }
  // Managed databases give no superuser, and only a superuser may even mention SUPERUSER in ALTER ROLE.
  // So: change the password only, and refuse to continue if the role could ignore Row-Level Security.
  if (role.rolsuper || role.rolbypassrls) {
    throw new Error('Role app_user is a superuser or has BYPASSRLS, so tenant isolation would not apply. Fix the role first.');
  }
  await client.query(`ALTER ROLE app_user WITH LOGIN PASSWORD ${pw}`);
}

// `--to=007` stops after migration 007 (expand) so the new code can be deployed before the contract step.
const to = process.argv.find((a) => a.startsWith('--to='))?.slice(5);

async function main() {
  const client = await adminPool.connect();
  try {
    // One runner at a time (several containers may start at once). Polling with TRY matters: a session blocked inside
    // pg_advisory_lock() holds a snapshot that CREATE INDEX CONCURRENTLY would wait for, which deadlocks.
    for (;;) {
      const { rows: [{ locked }] } = await client.query('SELECT pg_try_advisory_lock(727001) AS locked');
      if (locked) break;
      console.log('Another migration run is in progress; waiting…');
      await new Promise((r) => setTimeout(r, 1000));
    }
    await ensureAppRole(client);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);

    const files = (await fs.readdir(dir)).filter((f) => /\.(sql|js)$/.test(f)).sort();
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));

    for (const file of files) {
      if (to && file.slice(0, to.length) > to) break;
      if (applied.has(file)) continue;
      try {
        if (file.endsWith('.sql')) await applyInTransaction(client, file);
        else await applyOnline(client, file);
      } catch (err) {
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
      console.log(`✔ applied ${file}`);
    }
    console.log('Migrations up to date.');
  } finally {
    await client.query('SELECT pg_advisory_unlock_all()').catch(() => {});
    client.release();
    await adminPool.end();
  }
}

/** Plain SQL migrations: all or nothing. */
async function applyInTransaction(client, file) {
  const sql = await fs.readFile(path.join(dir, file), 'utf8');
  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

/** Online (.js) migrations manage their own short transactions and must be safe to run again if interrupted. */
async function applyOnline(client, file) {
  const migration = await import(pathToFileURL(path.join(dir, file)).href);
  await migration.up(client, {
    batchSize: Number(process.env.MIGRATE_BATCH_SIZE) || undefined,
    pauseMs: process.env.MIGRATE_PAUSE_MS === undefined ? undefined : Number(process.env.MIGRATE_PAUSE_MS),
  });
  await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
}

main().catch((err) => { console.error(err); process.exit(1); });
