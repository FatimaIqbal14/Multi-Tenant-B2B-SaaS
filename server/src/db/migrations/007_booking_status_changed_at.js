// 007: Week 6. EXPAND: bookings.status_changed_at ("when was this booking cancelled / confirmed?") and a better index.
//
// Written to run on a live table. Every step is safe to repeat, so an interrupted run is simply started again.
// It runs OUTSIDE a single transaction on purpose: that would hold the first lock until the last row was done.
import { createIndexConcurrently, sleep, withLockTimeout } from '../online.js';

export async function up(client, { batchSize = 2000, pauseMs = 20, log = console.log } = {}) {
  const ddl = (sql) => withLockTimeout(client, sql, { log });

  // 1. A nullable column with no default: a catalogue change only, no rows are rewritten.
  await ddl('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS status_changed_at timestamptz');

  // 2. The DATABASE keeps the column right from now on, so the previous version of the app (which has never heard of
  //    it) and the new version can run side by side during a rolling deploy.
  await client.query(`
    CREATE OR REPLACE FUNCTION set_status_changed_at() RETURNS trigger AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        NEW.status_changed_at = COALESCE(NEW.status_changed_at, now());
      ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
        NEW.status_changed_at = now();
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql`);
  await ddl(`CREATE OR REPLACE TRIGGER bookings_status_changed BEFORE INSERT OR UPDATE ON bookings
             FOR EACH ROW EXECUTE FUNCTION set_status_changed_at()`);

  // The backfill must not make 100,000 old bookings look as if they were edited today.
  await ddl(`CREATE OR REPLACE TRIGGER bookings_updated BEFORE UPDATE ON bookings FOR EACH ROW
             WHEN (current_setting('slotwise.backfill', true) IS DISTINCT FROM 'on')
             EXECUTE FUNCTION set_updated_at()`);

  // 3. Backfill in small transactions, walking the primary key, so row locks are held for milliseconds.
  //    Rows someone else is editing are skipped and picked up by the next pass.
  await client.query("SET slotwise.backfill = 'on'");
  let done = 0;
  try {
    for (;;) {
      let after = '00000000-0000-0000-0000-000000000000';
      for (;;) {
        const { rows: [batch] } = await client.query(
          `WITH picked AS (
             SELECT id FROM bookings WHERE id > $1 AND status_changed_at IS NULL ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED
           ), updated AS (
             UPDATE bookings b SET status_changed_at = b.updated_at FROM picked WHERE b.id = picked.id RETURNING b.id
           )
           SELECT count(*)::int AS n, (SELECT id FROM updated ORDER BY id DESC LIMIT 1) AS last FROM updated`,
          [after, batchSize]);
        if (!batch.n) break;
        after = batch.last;
        done += batch.n;
        if (done % (batchSize * 10) < batch.n) log(`  … backfilled ${done} rows`);
        await sleep(pauseMs);                       // leave room for application traffic and replication
      }
      const { rowCount } = await client.query('SELECT 1 FROM bookings WHERE status_changed_at IS NULL LIMIT 1');
      if (!rowCount) break;
      await sleep(200);
    }
  } finally {
    await client.query('RESET slotwise.backfill');
  }
  log(`  backfill complete (${done} rows this run)`);

  // 4. NOT NULL without a long lock: add an unvalidated CHECK (instant), validate it (reads and writes continue),
  //    then SET NOT NULL, which PostgreSQL can now prove from the constraint without scanning the table.
  const { rows: [column] } = await client.query(
    "SELECT attnotnull FROM pg_attribute WHERE attrelid = 'bookings'::regclass AND attname = 'status_changed_at'");
  if (!column.attnotnull) {
    await ddl('ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_changed_at_present');
    await ddl('ALTER TABLE bookings ADD CONSTRAINT bookings_status_changed_at_present CHECK (status_changed_at IS NOT NULL) NOT VALID');
    await client.query('ALTER TABLE bookings VALIDATE CONSTRAINT bookings_status_changed_at_present');
    await ddl('ALTER TABLE bookings ALTER COLUMN status_changed_at SET NOT NULL');
  }
  await ddl('ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_changed_at_present');

  // 5. The list filters by status and sorts by start time. Built without blocking writes.
  await createIndexConcurrently(client, 'bookings_tenant_status_starts_idx', 'ON bookings (tenant_id, status, starts_at)');

  await client.query('GRANT SELECT ON schema_migrations TO app_user');      // lets /ready see which migrations are applied
}
