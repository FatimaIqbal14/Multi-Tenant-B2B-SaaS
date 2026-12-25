// Proves the Week 6 migration is zero-downtime, on 100,000 bookings, while the application reads and writes.
// Uses its own throwaway databases; your data is not touched. Run: npm run test:migration   (takes a minute or two)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const { env } = await import('../src/config/env.js');
const ROWS = Number(process.env.MIGRATION_ROWS ?? 100_000);
const TEMPLATE = 'slotwise_mig_template';
const WORK = 'slotwise_mig_work';
const WORKERS = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withDb = (url, db) => { const u = new URL(url); u.pathname = `/${db}`; return u.toString(); };
const server = new pg.Client({ connectionString: withDb(env.DATABASE_ADMIN_URL, 'postgres') });
await server.connect();

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(false); console.log(`  ✘ ${name}\n      ${e.message}`); }
};

function script(db, file, args = [], { onLine } = {}) {
  const child = spawn(process.execPath, [path.join(here, file), ...args], {
    env: { ...process.env, DATABASE_ADMIN_URL: withDb(env.DATABASE_ADMIN_URL, db), DATABASE_URL: withDb(env.DATABASE_URL, db), MIGRATE_PAUSE_MS: '20' },
  });
  let out = '';
  const collect = (d) => { out += d; onLine?.(String(d), child); };
  child.stdout.on('data', collect); child.stderr.on('data', collect);
  const done = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal, out })));
  return { child, done };
}
const run = async (db, file, args) => {
  const r = await script(db, file, args).done;
  assert.equal(r.code, 0, r.out.slice(-800));
  return r.out;
};
const fresh = async (db) => {
  await server.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await server.query(`CREATE DATABASE ${db} TEMPLATE ${TEMPLATE}`);
};

/**
 * Application traffic as the restricted role, under RLS. `version` is which release of the code is "running":
 * 'old' has never heard of status_changed_at, 'new' reads it.
 */
async function startTraffic(db, versions) {
  const admin = new pg.Client({ connectionString: withDb(env.DATABASE_ADMIN_URL, db) });
  await admin.connect();
  const { rows: tenants } = await admin.query(
    `SELECT u.tenant_id AS id, u.id AS user_id,
            (SELECT array_agg(id) FROM (SELECT id FROM bookings b WHERE b.tenant_id = u.tenant_id ORDER BY id LIMIT 200) x) AS hot
       FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'owner'`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: withDb(env.DATABASE_URL, db), max: WORKERS });
  pool.on('error', () => {});                   // dropping the scratch database can cut a connection that is still closing
  const stats = { reads: [], writes: [], errors: [], touched: new Set(tenants.flatMap((t) => t.hot)) };
  let running = true;
  let n = 0;

  const tx = async (tenant, fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_tenant', $1, true)", [tenant.id]);
      await fn(client);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };
  const columns = { old: 'id, title, client_name, starts_at, status, notes, version', new: 'id, title, client_name, starts_at, status, notes, version, status_changed_at' };
  const operations = [
    ['reads', (c, t, v) => c.query(`SELECT ${columns[v]} FROM bookings WHERE status = 'confirmed' AND starts_at > now() ORDER BY starts_at LIMIT 20`)],
    ['reads', (c, t, v) => c.query(`SELECT ${columns[v]} FROM bookings WHERE id = $1`, [t.hot[n % t.hot.length]])],
    ['writes', async (c, t) => {
      const { rows: [r] } = await c.query(
        `INSERT INTO bookings (tenant_id, created_by, title, client_name, starts_at, ends_at)
         VALUES ($1, $2, 'Live traffic', 'Traffic', now() + interval '1 day', now() + interval '25 hours') RETURNING id`, [t.id, t.user_id]);
      stats.touched.add(r.id);
    }],
    ['writes', (c, t) => c.query("UPDATE bookings SET status = CASE status WHEN 'pending' THEN 'confirmed' ELSE 'pending' END WHERE id = $1", [t.hot[(n * 7) % t.hot.length]])],
    ['writes', (c, t) => c.query('UPDATE bookings SET notes = $1, version = version + 1 WHERE id = $2', [`edit ${n}`, t.hot[(n * 13) % t.hot.length]])],
  ];
  const worker = async () => {
    while (running) {
      n += 1;
      const tenant = tenants[n % tenants.length];
      const [kind, operation] = operations[n % operations.length];
      const version = versions[n % versions.length];
      const start = performance.now();
      try {
        await tx(tenant, (c) => operation(c, tenant, version));
        stats[kind].push(performance.now() - start);
      } catch (err) {
        stats.errors.push(`${version} ${kind}: ${err.message}`);
      }
      await sleep(5);
    }
  };
  const workers = Array.from({ length: WORKERS }, worker);
  await sleep(1000);                              // warm up
  stats.reads.length = 0; stats.writes.length = 0;
  return {
    stats,
    async stop() { running = false; await Promise.all(workers); await pool.end(); return stats; },
  };
}

const summary = (list) => {
  const s = [...list].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
  return { count: s.length, p50: at(0.5), p99: at(0.99), max: s.at(-1) ?? 0 };
};
const table = [];
const record = (label, seconds, stats) => {
  const w = summary(stats.writes); const r = summary(stats.reads);
  table.push({ run: label, seconds: +seconds.toFixed(1), reads: r.count, 'read p99 ms': +r.p99.toFixed(1), 'read max ms': +r.max.toFixed(0),
    writes: w.count, 'write p99 ms': +w.p99.toFixed(1), 'write max ms': +w.max.toFixed(0), errors: stats.errors.length });
  return { r, w };
};
const query = async (db, sql, params) => {
  const c = new pg.Client({ connectionString: withDb(env.DATABASE_ADMIN_URL, db) });
  await c.connect();
  try { return (await c.query(sql, params)).rows; } finally { await c.end(); }
};
const assertMigrated = async (db) => {
  const [{ nulls, total }] = await query(db, 'SELECT count(*) FILTER (WHERE status_changed_at IS NULL)::int AS nulls, count(*)::int AS total FROM bookings');
  assert.equal(nulls, 0); assert.ok(total >= ROWS);
  const [col] = await query(db, "SELECT attnotnull FROM pg_attribute WHERE attrelid = 'bookings'::regclass AND attname = 'status_changed_at'");
  assert.equal(col.attnotnull, true, 'column is not NOT NULL');
  const [idx] = await query(db, "SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = 'bookings_tenant_status_starts_idx'");
  assert.equal(idx?.indisvalid, true, 'new index is not valid');
};

console.log(`\nZero-downtime migration on ${ROWS.toLocaleString('en')} bookings\n`);
let naiveMaxWrite = 0;
try {
  await server.query(`DROP DATABASE IF EXISTS ${TEMPLATE} WITH (FORCE)`);
  await server.query(`CREATE DATABASE ${TEMPLATE}`);
  await run(TEMPLATE, '../src/db/migrate.js', ['--to=006']);                 // the Week 5 schema
  await run(TEMPLATE, '../src/db/seed.js');
  console.log(`  ${(await run(TEMPLATE, 'seed-large.js', [`--rows=${ROWS}`])).trim()}`);

  await check('expand + backfill + validate + index run while old and new code read and write: no errors', async () => {
    await fresh(WORK);
    await query(WORK, 'CREATE TABLE before AS SELECT id, updated_at FROM bookings');
    const traffic = await startTraffic(WORK, ['old']);
    const started = Date.now();
    await run(WORK, '../src/db/migrate.js', ['--to=007']);
    const seconds = (Date.now() - started) / 1000;
    const during = { reads: [...traffic.stats.reads], writes: [...traffic.stats.writes], errors: [...traffic.stats.errors] };
    const stats = await traffic.stop();
    const { w } = record('online (expand)', seconds, during);
    assert.deepEqual(stats.errors.slice(0, 3), []);
    assert.ok(w.count > 100, `only ${w.count} writes happened during the migration`);
    assert.ok(w.max < 2000, `a write was blocked for ${w.max.toFixed(0)} ms`);
    await assertMigrated(WORK);
    const changed = await query(WORK, 'SELECT b.id FROM bookings b JOIN before o USING (id) WHERE b.updated_at <> o.updated_at');
    const unexplained = changed.filter((r) => !stats.touched.has(r.id));
    assert.equal(unexplained.length, 0, `the backfill changed updated_at on ${unexplained.length} rows`);
  });

  await check('old and new releases run side by side; then the contract step drops the old index under load', async () => {
    let traffic = await startTraffic(WORK, ['old', 'new']);
    await sleep(2000);
    assert.deepEqual((await traffic.stop()).errors.slice(0, 3), []);
    traffic = await startTraffic(WORK, ['new']);                              // old release retired
    const started = Date.now();
    await run(WORK, '../src/db/migrate.js');
    await sleep(500);
    const stats = await traffic.stop();
    record('online (contract)', (Date.now() - started) / 1000, stats);
    assert.deepEqual(stats.errors.slice(0, 3), []);
    const left = await query(WORK, "SELECT 1 FROM pg_class WHERE relname = 'bookings_tenant_status_idx'");
    assert.equal(left.length, 0, 'old index still there');
  });

  await check('an interrupted migration (process killed mid-backfill) finishes when run again', async () => {
    await fresh(WORK);
    const first = script(WORK, '../src/db/migrate.js', ['--to=007'], { onLine: (text, child) => { if (text.includes('backfilled')) child.kill('SIGKILL'); } });
    assert.equal((await first.done).signal, 'SIGKILL', 'was not interrupted');
    await sleep(500);
    const [{ filled }] = await query(WORK, 'SELECT count(status_changed_at)::int AS filled FROM bookings');
    assert.ok(filled > 0 && filled < ROWS, `expected a partial backfill, got ${filled}`);
    await run(WORK, '../src/db/migrate.js');
    await assertMigrated(WORK);
  });

  await check('for comparison, the NAIVE migration (one transaction) blocks the application', async () => {
    await fresh(WORK);
    const traffic = await startTraffic(WORK, ['old']);
    const started = Date.now();
    await query(WORK, `BEGIN;
      ALTER TABLE bookings ADD COLUMN status_changed_at timestamptz;
      UPDATE bookings SET status_changed_at = updated_at;
      ALTER TABLE bookings ALTER COLUMN status_changed_at SET NOT NULL;
      CREATE INDEX bookings_tenant_status_starts_idx ON bookings (tenant_id, status, starts_at);
      COMMIT;`).catch(async (err) => { await traffic.stop(); throw err; });
    const seconds = (Date.now() - started) / 1000;
    await sleep(100);
    const stats = await traffic.stop();
    const { w } = record('naive (for contrast)', seconds, stats);
    naiveMaxWrite = w.max;
    if (stats.errors.length) console.log(`      naive run error example: ${stats.errors[0]}`);
    const online = table.find((t) => t.run === 'online (expand)');
    assert.ok(w.max > online['write max ms'] * 2, `naive ${w.max.toFixed(0)} ms vs online ${online['write max ms']} ms`);
  });
} finally {
  await server.query(`DROP DATABASE IF EXISTS ${WORK} WITH (FORCE)`);
  await server.query(`DROP DATABASE IF EXISTS ${TEMPLATE} WITH (FORCE)`);
  await server.end();
}

console.log('');
console.table(table);
console.log(`Longest time one write was blocked by the naive migration: ${(naiveMaxWrite / 1000).toFixed(1)} s`);
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} check(s) FAILED\n` : `\nAll ${results.length} migration checks passed ✅\n`);
process.exit(failed ? 1 : 0);
