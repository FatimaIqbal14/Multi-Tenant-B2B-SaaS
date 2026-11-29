import { asyncRouter } from '../lib/asyncRouter.js';
import { withTenant } from '../db/pool.js';
import { HttpError } from '../lib/httpError.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { createBookingSchema, updateBookingSchema, listQuerySchema, checkTimes } from '../lib/bookingSchemas.js';
import { runIdempotent, readIdempotencyKey } from '../lib/idempotency.js';

const router = asyncRouter();
router.use(requireAuth);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMN = {
  title: 'title', clientName: 'client_name', clientEmail: 'client_email',
  startsAt: 'starts_at', endsAt: 'ends_at', status: 'status', notes: 'notes',
};
const SELECT = `
  SELECT b.id, b.title, b.client_name, b.client_email, b.starts_at, b.ends_at, b.status, b.notes,
         b.created_at, b.updated_at, b.created_by, u.name AS created_by_name
    FROM bookings b
    JOIN users u ON u.id = b.created_by AND u.tenant_id = b.tenant_id`;

const toBooking = (r) => ({
  id: r.id,
  title: r.title,
  clientName: r.client_name,
  clientEmail: r.client_email,
  startsAt: r.starts_at.toISOString(),
  endsAt: r.ends_at.toISOString(),
  status: r.status,
  notes: r.notes,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  createdBy: { id: r.created_by, name: r.created_by_name },
});

async function fetchOne(db, id) {
  const { rows } = await db.query(`${SELECT} WHERE b.id = $1`, [id]);
  return rows[0] ? toBooking(rows[0]) : null;
}

const requireUuid = (req, _res, next) =>
  UUID.test(req.params.id) ? next() : next(new HttpError(404, 'Booking not found.'));

function assertCanModify(auth, row) {
  const privileged = auth.role === 'owner' || auth.role === 'admin';
  if (!privileged && row.created_by !== auth.userId) {
    throw new HttpError(403, 'Only the person who created this booking, or an admin, can change it.');
  }
}

// ------------------------------------------------------------------ list
router.get('/', validate(listQuerySchema, 'query'), async (req, res) => {
  const { from, to, status, q, page, limit, order } = req.query;
  const where = [];
  const params = [];
  const add = (sql, value) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };

  if (from) add('b.ends_at > ?', from);          // overlaps the window [from, to)
  if (to) add('b.starts_at < ?', to);
  if (status) add('b.status = ?', status);
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    const n = params.length;
    where.push(`(b.title ILIKE $${n} OR b.client_name ILIKE $${n} OR b.client_email ILIKE $${n})`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const out = await withTenant(req.auth.tenantId, async (db) => {
    const count = await db.query(`SELECT count(*)::int AS total FROM bookings b ${clause}`, params);
    const dir = order === 'desc' ? 'DESC' : 'ASC';
    const rows = await db.query(
      `${SELECT} ${clause} ORDER BY b.starts_at ${dir}, b.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]);
    return { rows: rows.rows, total: count.rows[0].total };
  });

  res.json({
    data: out.rows.map(toBooking),
    meta: { total: out.total, page, limit, totalPages: Math.max(1, Math.ceil(out.total / limit)) },
  });
});

// ---------------------------------------------------------------- create
router.post('/', validate(createBookingSchema), async (req, res) => {
  const key = readIdempotencyKey(req);
  const { tenantId, userId } = req.auth;
  const b = req.body;

  const result = await runIdempotent({
    tenantId, userId, key,
    request: { method: 'POST', path: '/bookings', body: b },
    handler: async (db) => {
      const { rows } = await db.query(
        `INSERT INTO bookings (tenant_id, created_by, title, client_name, client_email, starts_at, ends_at, status, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [tenantId, userId, b.title, b.clientName, b.clientEmail, b.startsAt, b.endsAt, b.status, b.notes]);
      return { status: 201, body: await fetchOne(db, rows[0].id) };
    },
  });

  if (result.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(result.status).json(result.body);
});

// ------------------------------------------------------------------- get
router.get('/:id', requireUuid, async (req, res) => {
  const booking = await withTenant(req.auth.tenantId, (db) => fetchOne(db, req.params.id));
  if (!booking) throw new HttpError(404, 'Booking not found.');
  res.json(booking);
});

// ----------------------------------------------------------------- patch
// PATCH is idempotent by nature: sending the same body twice leaves the same final state.
router.patch('/:id', requireUuid, validate(updateBookingSchema), async (req, res) => {
  const booking = await withTenant(req.auth.tenantId, async (db) => {
    const { rows: [current] } = await db.query('SELECT * FROM bookings WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!current) throw new HttpError(404, 'Booking not found.');
    assertCanModify(req.auth, current);

    const issue = checkTimes(req.body.startsAt ?? current.starts_at.toISOString(), req.body.endsAt ?? current.ends_at.toISOString());
    if (issue) throw new HttpError(422, 'Please fix the highlighted fields.', { endsAt: issue });

    const sets = [];
    const params = [];
    for (const [field, value] of Object.entries(req.body)) {   // keys are limited to the strict schema
      params.push(value);
      sets.push(`${COLUMN[field]} = $${params.length}`);
    }
    params.push(req.params.id);
    await db.query(`UPDATE bookings SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    return fetchOne(db, req.params.id);
  });
  res.json(booking);
});

// ---------------------------------------------------------------- delete
router.delete('/:id', requireUuid, async (req, res) => {
  await withTenant(req.auth.tenantId, async (db) => {
    const { rows: [current] } = await db.query('SELECT created_by FROM bookings WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!current) throw new HttpError(404, 'Booking not found.');
    assertCanModify(req.auth, current);
    await db.query('DELETE FROM bookings WHERE id = $1', [req.params.id]);
  });
  res.status(204).end();
});

export default router;
