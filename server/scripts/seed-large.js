// Fill the database with a large, realistic set of bookings, spread over the seeded organizations.
//   npm run seed && npm run seed:large            (100,000 rows)
//   npm run seed:large -- --rows=250000
// Development and testing only. `npm run seed:reset` removes it again.
import { adminPool } from '../src/db/admin.js';

const rows = Number(process.argv.find((a) => a.startsWith('--rows='))?.slice(7) ?? 100_000);
if (!Number.isInteger(rows) || rows < 1) { console.error('--rows must be a positive whole number'); process.exit(1); }
if (process.env.NODE_ENV === 'production') { console.error('Refusing to add test data in production.'); process.exit(1); }

const started = Date.now();
const result = await adminPool.query(
  `WITH owners AS (
     SELECT u.tenant_id, u.id AS user_id, row_number() OVER (ORDER BY u.tenant_id) - 1 AS n
       FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'owner'
   ), total AS (SELECT count(*) AS c FROM owners)
   INSERT INTO bookings (tenant_id, created_by, title, client_name, client_email, starts_at, ends_at, status, notes, created_at, updated_at)
   SELECT o.tenant_id, o.user_id,
          (ARRAY['Consultation','Follow-up','Cleaning','Assessment','Workshop','Review'])[1 + i % 6] || ' #' || i,
          'Client ' || (i % 5000), 'client' || (i % 5000) || '@example.com',
          slot, slot + interval '45 minutes',
          (ARRAY['confirmed','confirmed','confirmed','pending','cancelled'])[1 + (i / 7) % 5],
          '', slot - interval '10 days', slot - interval '3 days'
     FROM generate_series(1, $1::int) AS i
     CROSS JOIN LATERAL (SELECT date_trunc('hour', now()) - interval '400 days' + (i % 14000) * interval '1 hour' AS slot) s
     JOIN owners o ON o.n = i % (SELECT c FROM total)`,
  [rows]);
await adminPool.query('ANALYZE bookings');
console.log(result.rowCount
  ? `✔ added ${result.rowCount.toLocaleString('en')} bookings in ${((Date.now() - started) / 1000).toFixed(1)}s`
  : 'No organizations found. Run `npm run seed` first.');
await adminPool.end();
