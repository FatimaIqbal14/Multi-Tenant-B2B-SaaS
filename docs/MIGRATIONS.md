# Zero-downtime database migrations

How to change the schema while people are using Slotwise, and the Week 6 change that demonstrates it.

## The rule

During a rolling deploy the **old** and the **new** version of the app run at the same time, against one database.
So every step must be safe for both. Never rename, retype or drop something the running version still uses, and never
hold a lock for longer than a moment.

## Expand, then contract

| Step | What happens | Safe to roll back the app? |
|---|---|---|
| 1. **Expand** | Add the new column / index / table. Nullable, or with a constant default. Add a trigger so the database fills it whichever version writes | yes |
| 2. **Backfill** | Fill existing rows in small batches, each its own transaction | yes |
| 3. **Constrain** | `CHECK … NOT VALID`, then `VALIDATE`, then `SET NOT NULL` | yes |
| 4. **Deploy** | Release the version that uses the new shape | yes |
| 5. **Contract** | In a later release, remove what nothing uses any more | **no**, which is why it is separate |

```bash
npm run migrate -- --to=007   # expand, backfill, constrain (old app keeps running)
# deploy the new version everywhere; watch it
npm run migrate               # contract (008)
```

On a fresh database (your laptop, CI, `docker compose up`) `npm run migrate` simply runs everything.

## The Week 6 change

The app now shows **when** a booking's status last changed ("Cancelled on 3 March"), and the list's filter-by-status
query gets an index that also covers the sort order.

| File | Phase | Does |
|---|---|---|
| `007_booking_status_changed_at.js` | expand | new column, trigger, backfill, `NOT NULL`, `CREATE INDEX CONCURRENTLY` |
| `008_drop_old_status_index.js` | contract | drops the `(tenant_id, status)` index, after checking the new one is valid |

## Lock safety checklist

| Danger | What the migration does instead |
|---|---|
| `ALTER TABLE` waiting for a lock makes every later query queue behind it | `lock_timeout = 500ms` and retry (`db/online.js`) |
| One huge `UPDATE` locks every row until it commits | batches of 2,000 by primary key, `SKIP LOCKED`, a pause between batches |
| `SET NOT NULL` scans the whole table under an exclusive lock | validated `CHECK` constraint first |
| `CREATE INDEX` blocks writes | `CONCURRENTLY`; a half-built index is detected and rebuilt |
| Backfill rewrites `updated_at` on every row | the trigger is skipped when `slotwise.backfill = on` |
| Interrupted half way | every step can be repeated; run `npm run migrate` again |
| Two containers migrate at once | a try-lock: the second runner waits |

## Measured on 100,000 bookings

`npm run test:migration` builds a throwaway database at the Week 5 schema, adds 100,000 bookings, runs eight
concurrent application workers as the restricted role (with Row-Level Security) and migrates underneath them. One run
on the development sandbox (2 CPUs); your numbers will differ:

| Run | Duration | Slowest read | Slowest write | Errors |
|---|---|---|---|---|
| Online, expand (old app running) | 4.2 s | 14 ms | 20 ms | 0 |
| Online, contract (new app running) | 0.6 s | 7 ms | 7 ms | 0 |
| Naive, one transaction (for contrast) | 1.8 s | 1814 ms | 1816 ms | 24 |

The naive version is quicker to finish but stalls every request, and the old app's inserts fail
(`null value in column "status_changed_at"`). On a bigger table the stall grows with the number of rows.

The test also checks that the backfill left `updated_at` alone, that a migration killed with `SIGKILL` half way
finishes on the next run, and that old and new code work side by side.

## Rolling back

- **Before the contract step:** deploy the previous app version. The extra column, trigger and index are harmless to
  it, so leave the database alone.
- **After the contract step:** recreate the old index with
  `CREATE INDEX CONCURRENTLY bookings_tenant_status_idx ON bookings (tenant_id, status);`
- Prefer a new "forward" migration over editing or reversing one that has already run.

## Limits

- Tested with PostgreSQL 16 on one machine, without replicas; replication lag under backfill was not measured.
- Migrations 001 to 006 predate this procedure. They ran on empty or tiny tables.
