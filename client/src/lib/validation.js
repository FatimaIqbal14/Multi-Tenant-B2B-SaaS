import { z } from 'zod';

// Mirrors server/src/lib/schemas.js so users get instant feedback; the server re-validates everything.
const RESERVED = ['www', 'api', 'app', 'admin', 'auth', 'login', 'static', 'mail', 'billing', 'support'];

export const slug = z.string().trim().toLowerCase()
  .min(3, 'Use at least 3 characters')
  .max(30, 'Use 30 characters or fewer')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and single hyphens')
  .refine((s) => !RESERVED.includes(s), 'That address is reserved');

export const email = z.string().trim().min(1, 'Enter your email').email('Enter a valid email address');

export const password = z.string()
  .min(8, 'Use at least 8 characters')
  .regex(/[a-z]/, 'Add a lowercase letter')
  .regex(/[A-Z]/, 'Add an uppercase letter')
  .regex(/\d/, 'Add a number');

const fullName = z.string().trim().min(2, 'Enter your full name');
const matches = (data) => data.password === data.confirmPassword;
const mismatch = { message: 'Passwords don’t match', path: ['confirmPassword'] };

export const orgStepSchema = z.object({
  orgName: z.string().trim().min(2, 'Enter your organization name').max(80),
  slug,
});
export const adminStepSchema = z.object({
  name: fullName, email, password, confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(matches, mismatch);

export const registerSchema = z.object({
  slug, name: fullName, email, password, confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(matches, mismatch);

export const loginSchema = z.object({ slug, email, password: z.string().min(1, 'Enter your password') });
export const forgotSchema = z.object({ slug, email });
export const resetSchema = z.object({
  slug, password, confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(matches, mismatch);

export const slugify = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

// ------------------------------------------------------------------ bookings
export const STATUSES = ['confirmed', 'pending', 'cancelled'];

export const bookingFormSchema = z.object({
  title: z.string().trim().min(2, 'Enter a title').max(120, 'Use 120 characters or fewer'),
  clientName: z.string().trim().min(2, 'Enter the client’s name').max(120, 'Use 120 characters or fewer'),
  clientEmail: z.string().trim().max(254)
    .refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid email address'),
  date: z.string().min(1, 'Choose a date'),
  startTime: z.string().min(1, 'Choose a start time'),
  endTime: z.string().min(1, 'Choose an end time'),
  status: z.enum(STATUSES),
  notes: z.string().max(2000, 'Use 2,000 characters or fewer'),
}).superRefine((d, ctx) => {
  if (d.startTime && d.endTime && d.endTime <= d.startTime) {
    ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'End time must be after the start time' });
  }
});

// ------------------------------------------------------------------ tenant settings
// Mirrors server/src/settings/schema.js. The form keeps every value as a string (that's what inputs give us);
// toSettingsPayload() converts to the types the API expects.
export const SETTING_DEFAULTS = {
  timezone: 'UTC', defaultDurationMinutes: 30, bufferMinutes: 0, minNoticeHours: 1, maxAdvanceDays: 90,
  businessHoursStart: '09:00', businessHoursEnd: '17:00', allowOnlineBooking: true, brandColor: '#0E3B43', confirmationMessage: '',
};
export const NUMERIC_SETTINGS = ['defaultDurationMinutes', 'bufferMinutes', 'minNoticeHours', 'maxAdvanceDays'];

const whole = (min, max, unit) => z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v)) : v),
  z.number({ invalid_type_error: 'Enter a number' }).int(`Use whole ${unit}`).min(min, min === 0 ? 'Cannot be negative' : `At least ${min} ${unit}`).max(max, `At most ${max} ${unit}`),
);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time');

export const settingsFormSchema = z.object({
  timezone: z.string().min(1, 'Choose a time zone'),
  defaultDurationMinutes: whole(5, 480, 'minutes'),
  bufferMinutes: whole(0, 120, 'minutes'),
  minNoticeHours: whole(0, 720, 'hours'),
  maxAdvanceDays: whole(1, 365, 'days'),
  businessHoursStart: hhmm,
  businessHoursEnd: hhmm,
  allowOnlineBooking: z.boolean(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #0E3B43'),
  confirmationMessage: z.string().max(500, 'Use 500 characters or fewer'),
}).superRefine((d, ctx) => {
  if (d.businessHoursStart && d.businessHoursEnd && d.businessHoursEnd <= d.businessHoursStart) {
    ctx.addIssue({ code: 'custom', path: ['businessHoursEnd'], message: 'Closing time must be after opening time' });
  }
});

/** Server settings -> form values (numbers become strings). */
export const settingsToForm = (s) => Object.fromEntries(Object.entries({ ...SETTING_DEFAULTS, ...s }).map(([k, v]) => [k, NUMERIC_SETTINGS.includes(k) ? String(v) : v]));

/** Form values -> typed settings, or null while the form has errors. */
export function toSettingsPayload(form) {
  const r = settingsFormSchema.safeParse(form);
  return r.success ? { ...r.data, brandColor: r.data.brandColor.toUpperCase(), confirmationMessage: r.data.confirmationMessage.trim() } : null;
}

export function settingsFormErrors(form) {
  const r = settingsFormSchema.safeParse(form);
  const out = {};
  if (!r.success) for (const i of r.error.issues) out[i.path[0]] ??= i.message;
  return out;
}

/** Only the settings that differ from what the server has (we send a partial PATCH). */
export function changedSettings(payload, server) {
  if (!payload) return {};
  return Object.fromEntries(Object.entries(payload).filter(([k, v]) => v !== server[k]));
}
