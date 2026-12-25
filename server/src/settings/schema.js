import { z } from 'zod';

// ---------------------------------------------------------------------------------------------------------
// Tenant settings. Two groups:
//   general : the organization's name and time zone (stored in their own tenants columns)
//   booking : rules enforced when bookings are created or rescheduled (stored in tenants.settings -> booking)
// ---------------------------------------------------------------------------------------------------------
const isTimeZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour)');
const whole = { invalid_type_error: 'Enter a whole number' };

const generalFields = {
  name: z.string().trim().min(2, 'Enter your organization name').max(80, 'Use 80 characters or fewer'),
  timezone: z.string().refine(isTimeZone, 'Choose a valid time zone, e.g. Asia/Karachi'),
};
const bookingFields = {
  defaultDurationMinutes: z.number(whole).int('Enter a whole number').min(5, 'At least 5 minutes').max(480, 'At most 480 minutes (8 hours)'),
  minNoticeHours: z.number(whole).int('Enter a whole number').min(0, 'Cannot be negative').max(720, 'At most 720 hours (30 days)'),
  maxDaysAhead: z.number(whole).int('Enter a whole number').min(1, 'At least 1 day').max(730, 'At most 730 days'),
};

export const DEFAULT_BOOKING = Object.freeze({
  defaultDurationMinutes: 60,
  minNoticeHours: 0,
  maxDaysAhead: 365,
  businessHours: Object.freeze({ start: '09:00', end: '17:00' }),
});

const closesAfterOpens = (b, ctx) => {
  if (b.businessHours.end <= b.businessHours.start) {
    ctx.addIssue({ code: 'custom', path: ['businessHours', 'end'], message: 'Closing time must be after opening time' });
  }
};

/** The complete, valid booking-rules object. */
export const bookingSettingsSchema = z.object({
  ...bookingFields,
  businessHours: z.object({ start: hhmm, end: hhmm }).strict(),
}).strict().superRefine(closesAfterOpens);

/** What PATCH /settings accepts. Strict: unknown fields are rejected, never silently ignored. */
export const settingsPatchSchema = z.object({
  expectedVersion: z.number().int().min(1).optional(),     // optimistic concurrency, like bookings
  general: z.object(generalFields).partial().strict().optional(),
  booking: z.object({
    ...bookingFields,
    businessHours: z.object({ start: hhmm, end: hhmm }).partial().strict(),
  }).partial().strict().optional(),
}).strict().refine((d) => d.general || d.booking, { message: 'Provide at least one setting to change' });

/** Deep merge for the one nested object (business hours). */
export const mergeBooking = (base, patch = {}) => ({
  ...base, ...patch, businessHours: { ...base.businessHours, ...(patch.businessHours ?? {}) },
});

/**
 * Stored JSON -> a complete, valid object. Missing keys get defaults; if the stored value is somehow invalid
 * (hand-edited row, old format) we fall back to defaults instead of breaking every booking in the tenant.
 */
export function resolveBooking(raw) {
  const known = {};
  if (raw && typeof raw === 'object') {
    for (const k of ['defaultDurationMinutes', 'minNoticeHours', 'maxDaysAhead']) if (k in raw) known[k] = raw[k];
    if (raw.businessHours && typeof raw.businessHours === 'object') known.businessHours = { start: raw.businessHours.start, end: raw.businessHours.end };
  }
  const parsed = bookingSettingsSchema.safeParse(mergeBooking(DEFAULT_BOOKING, known));
  return parsed.success ? parsed.data : { ...DEFAULT_BOOKING, businessHours: { ...DEFAULT_BOOKING.businessHours } };
}
