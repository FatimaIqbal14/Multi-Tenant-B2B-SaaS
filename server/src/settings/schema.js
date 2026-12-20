import { z } from 'zod';

/**
 * The tenant settings contract. Defaults live HERE, not in the database, so a tenant that never
 * opened the settings page still gets sensible values and new settings can be added without a data migration.
 */
export const DEFAULTS = Object.freeze({
  timezone: 'UTC',
  defaultDurationMinutes: 30,
  bufferMinutes: 0,
  minNoticeHours: 1,
  maxAdvanceDays: 90,
  businessHoursStart: '09:00',
  businessHoursEnd: '17:00',
  allowOnlineBooking: true,
  brandColor: '#0E3B43',
  confirmationMessage: '',
});

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isTimeZone = (tz) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};

const fields = {
  timezone: z.string().trim().min(1, 'Choose a time zone').refine(isTimeZone, 'Unknown time zone (use a name like Europe/London)'),
  defaultDurationMinutes: z.number({ invalid_type_error: 'Enter a number' }).int('Use whole minutes').min(5, 'At least 5 minutes').max(480, 'At most 480 minutes'),
  bufferMinutes: z.number({ invalid_type_error: 'Enter a number' }).int('Use whole minutes').min(0, 'Cannot be negative').max(120, 'At most 120 minutes'),
  minNoticeHours: z.number({ invalid_type_error: 'Enter a number' }).int('Use whole hours').min(0, 'Cannot be negative').max(720, 'At most 720 hours'),
  maxAdvanceDays: z.number({ invalid_type_error: 'Enter a number' }).int('Use whole days').min(1, 'At least 1 day').max(365, 'At most 365 days'),
  businessHoursStart: z.string().regex(HHMM, 'Use 24-hour HH:MM'),
  businessHoursEnd: z.string().regex(HHMM, 'Use 24-hour HH:MM'),
  allowOnlineBooking: z.boolean({ invalid_type_error: 'Must be true or false' }),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0E3B43').transform((c) => c.toUpperCase()),
  confirmationMessage: z.string().trim().max(500, 'Use 500 characters or fewer'),
};

export const SETTING_KEYS = Object.keys(DEFAULTS);

/** Rules that involve more than one field. Returns { field: message } (empty = fine). */
export function crossFieldErrors(s) {
  const errors = {};
  if (s.businessHoursStart >= s.businessHoursEnd) errors.businessHoursEnd = 'Closing time must be after opening time';
  return errors;
}

/** What an admin may send: any subset of known settings, strictly (unknown keys are rejected), at least one. */
export const patchSchema = z.object({
  ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])),
  expectedVersion: z.number().int().min(1).optional(),
}).strict().refine((b) => Object.keys(b).some((k) => k !== 'expectedVersion'), { message: 'Send at least one setting to change.' });

/**
 * Turn whatever is stored (jsonb + timezone column) into a complete, valid settings object.
 * Any value that is missing or no longer valid falls back to its default instead of breaking the page.
 */
export function normalize(stored = {}, timezone) {
  const out = { ...DEFAULTS };
  for (const key of SETTING_KEYS) {
    const raw = key === 'timezone' ? timezone : stored?.[key];
    const parsed = fields[key].safeParse(raw);
    if (parsed.success) out[key] = parsed.data;
  }
  if (Object.keys(crossFieldErrors(out)).length) {
    out.businessHoursStart = DEFAULTS.businessHoursStart;
    out.businessHoursEnd = DEFAULTS.businessHoursEnd;
  }
  return out;
}
