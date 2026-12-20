import { z } from 'zod';

/**
 * Tenant settings: the shape the admin UI edits and the cache stores.
 *  - `name` and `timezone` live in their own tenants columns (other code already reads them),
 *  - everything else lives in tenants.settings (jsonb), merged over DEFAULT_SETTINGS on read so an
 *    organization that has never opened the page still gets a complete, valid object.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  businessHours: { start: '09:00', end: '17:00' },
  workingDays: [1, 2, 3, 4, 5],          // 0 = Sunday ... 6 = Saturday
  defaultDurationMinutes: 30,
  bufferMinutes: 0,
  minNoticeHours: 2,
  maxAdvanceDays: 90,
  allowClientCancellation: true,
  reminderHoursBefore: 24,               // 0 = reminders off
  brandColor: '#0E3B43',
});

const JSON_KEYS = Object.keys(DEFAULT_SETTINGS);

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time like 09:00');
const isTimeZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

export const settingsSchema = z.object({
  name: z.string().trim().min(2, 'Enter your organization name').max(80, 'Use 80 characters or fewer'),
  timezone: z.string().refine(isTimeZone, 'Choose a valid time zone, e.g. Europe/London'),
  businessHours: z.object({ start: hhmm, end: hhmm }).strict()
    .refine((h) => h.end > h.start, { message: 'Closing time must be after opening time', path: ['end'] }),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one working day').max(7)
    .refine((d) => new Set(d).size === d.length, 'Each day can only be listed once')
    .transform((d) => [...d].sort((a, b) => a - b)),
  defaultDurationMinutes: z.number().int('Use whole minutes').min(5, 'At least 5 minutes').max(480, 'At most 480 minutes (8 hours)'),
  bufferMinutes: z.number().int('Use whole minutes').min(0, 'Cannot be negative').max(120, 'At most 120 minutes'),
  minNoticeHours: z.number().int('Use whole hours').min(0, 'Cannot be negative').max(720, 'At most 720 hours (30 days)'),
  maxAdvanceDays: z.number().int('Use whole days').min(1, 'At least 1 day').max(730, 'At most 730 days (2 years)'),
  allowClientCancellation: z.boolean(),
  reminderHoursBefore: z.number().int('Use whole hours').min(0, 'Cannot be negative').max(168, 'At most 168 hours (1 week)'),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0E3B43').transform((c) => c.toUpperCase()),
}).strict();

export const updateSettingsSchema = z.object({
  expectedVersion: z.number().int().min(1),
  settings: settingsSchema,
}).strict();

/** A tenants row -> the public settings entry that gets cached and returned by the API. */
export function rowToEntry(row) {
  const stored = row.settings && typeof row.settings === 'object' ? row.settings : {};
  const merged = {};
  for (const k of JSON_KEYS) merged[k] = stored[k] ?? DEFAULT_SETTINGS[k];
  return {
    version: row.settings_version,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    settings: { name: row.name, timezone: row.timezone, ...structuredClone(merged) },
  };
}

/** The settings object -> what goes into the jsonb column (name/timezone have their own columns). */
export function jsonPart(settings) {
  const out = {};
  for (const k of JSON_KEYS) out[k] = settings[k];
  return out;
}
