// 008: Week 6. CONTRACT: remove the index that 007 replaced. In a rolling deploy, run this only after the new
// version is serving all traffic and you are sure you will not roll back (`npm run migrate -- --to=007` stops before it).
export async function up(client) {
  const { rows: [index] } = await client.query(
    `SELECT i.indisvalid AS valid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relname = 'bookings_tenant_status_starts_idx'`);
  if (!index?.valid) throw new Error('the replacement index is missing or invalid; not dropping the old one');
  await client.query('DROP INDEX CONCURRENTLY IF EXISTS bookings_tenant_status_idx');
}
