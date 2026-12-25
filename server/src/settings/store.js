import { withTenant } from '../db/pool.js';
import { HttpError } from '../lib/httpError.js';
import { bookingSettingsSchema, mergeBooking, resolveBooking } from './schema.js';

// The database is the source of truth. Everything in ../cache is a copy that must never disagree with it for long.
const COLUMNS = 'name, timezone, settings, settings_version, settings_updated_at, settings_updated_by_name';

export function toEffective(row) {
  return {
    version: row.settings_version,
    general: { name: row.name, timezone: row.timezone },
    booking: resolveBooking(row.settings?.booking),
    updatedAt: row.settings_updated_at?.toISOString() ?? null,
    updatedBy: row.settings_updated_by_name ?? null,
  };
}

const select = async (db, lock = '') =>
  (await db.query(`SELECT ${COLUMNS} FROM tenants WHERE id = app_current_tenant() ${lock}`)).rows[0];

/** Read a tenant's effective settings straight from PostgreSQL (used on a cache miss, and when Redis is down). */
export const loadSettings = (tenantId) => withTenant(tenantId, async (db) => toEffective(await select(db)));

/** Apply a validated patch. One transaction; the row is locked so two simultaneous edits cannot interleave. */
export function updateSettings(tenantId, patch, actorName) {
  const { expectedVersion, general = {}, booking = {} } = patch;

  return withTenant(tenantId, async (db) => {
    const row = await select(db, 'FOR UPDATE');
    const current = toEffective(row);

    if (expectedVersion !== undefined && expectedVersion !== current.version) {
      throw new HttpError(409, 'Someone else changed these settings while you were editing. Your changes were not saved.', undefined, 'EDIT_CONFLICT');
    }

    const nextGeneral = { ...current.general, ...general };
    const nextBooking = mergeBooking(current.booking, booking);
    const checked = bookingSettingsSchema.safeParse(nextBooking);          // cross-field rules (closing after opening)
    if (!checked.success) {
      const fields = {};
      for (const issue of checked.error.issues) fields[`booking.${issue.path.join('.')}`] ??= issue.message;
      throw new HttpError(422, 'Please fix the highlighted fields.', fields);
    }

    await db.query(
      `UPDATE tenants
          SET name = $1, timezone = $2, settings = $3,
              settings_version = settings_version + 1, settings_updated_at = now(), settings_updated_by_name = $4
        WHERE id = app_current_tenant()`,
      [nextGeneral.name, nextGeneral.timezone, { ...(row.settings ?? {}), booking: checked.data }, actorName]);

    return toEffective(await select(db));
  });
}
