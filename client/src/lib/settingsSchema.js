import { z } from 'zod';

// Mirrors server/src/settings/schema.js so people get instant feedback; the server re-validates everything.
// Plain refinements (no .pipe / .transform) so that ALL problems are reported together: Zod skips object-level rules
// (like "closes after opens") when a field failed inside a transform, which would hide one error until the others were fixed.
// The values stay strings here and become numbers in toPatch().
const whole = (min, max) => z.string().trim().superRefine((v, ctx) => {
  if (!/^\d+$/.test(v)) { ctx.addIssue({ code: 'custom', message: 'Enter a whole number' }); return; }
  const n = Number(v);
  if (n < min) ctx.addIssue({ code: 'custom', message: `At least ${min}` });
  else if (n > max) ctx.addIssue({ code: 'custom', message: `At most ${max}` });
});
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time');

export const settingsFormSchema = z.object({
  name: z.string().trim().min(2, 'Enter your organization name').max(80, 'Use 80 characters or fewer'),
  timezone: z.string().min(1, 'Choose a time zone'),
  defaultDurationMinutes: whole(5, 480),
  minNoticeHours: whole(0, 720),
  maxDaysAhead: whole(1, 730),
  hoursStart: time,
  hoursEnd: time,
}).superRefine((d, ctx) => {
  if (d.hoursStart && d.hoursEnd && d.hoursEnd <= d.hoursStart) {
    ctx.addIssue({ code: 'custom', path: ['hoursEnd'], message: 'Closing time must be after opening time' });
  }
});

/** Server settings -> the form's string values. */
export const toForm = (s) => ({
  name: s.general.name,
  timezone: s.general.timezone,
  defaultDurationMinutes: String(s.booking.defaultDurationMinutes),
  minNoticeHours: String(s.booking.minNoticeHours),
  maxDaysAhead: String(s.booking.maxDaysAhead),
  hoursStart: s.booking.businessHours.start,
  hoursEnd: s.booking.businessHours.end,
});

/** Validated form data -> PATCH body. `expectedVersion` makes the server refuse to overwrite someone else's newer save. */
export const toPatch = (d, expectedVersion) => ({
  expectedVersion,
  general: { name: d.name, timezone: d.timezone },
  booking: {
    defaultDurationMinutes: Number(d.defaultDurationMinutes),
    minNoticeHours: Number(d.minNoticeHours),
    maxDaysAhead: Number(d.maxDaysAhead),
    businessHours: { start: d.hoursStart, end: d.hoursEnd },
  },
});

const FIELD_MAP = {
  'general.name': 'name',
  'general.timezone': 'timezone',
  'booking.defaultDurationMinutes': 'defaultDurationMinutes',
  'booking.minNoticeHours': 'minNoticeHours',
  'booking.maxDaysAhead': 'maxDaysAhead',
  'booking.businessHours.start': 'hoursStart',
  'booking.businessHours.end': 'hoursEnd',
};
export const fromServerFields = (fields = {}) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [FIELD_MAP[k] ?? k, v]));

const FALLBACK_ZONES = ['UTC', 'Asia/Karachi', 'Asia/Dubai', 'Asia/Kolkata', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney'];
export function timezoneOptions(current) {
  let zones;
  try { zones = Intl.supportedValuesOf('timeZone'); } catch { zones = FALLBACK_ZONES; }
  return zones.includes(current) ? zones : [current, ...zones];
}

/** "08:00" + 45 minutes -> "08:45" (clamped to the end of the day: a booking can't span midnight in the form). */
export function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
