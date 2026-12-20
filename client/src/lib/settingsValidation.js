// Client-side checks for the settings form. They mirror server/src/lib/settingsSchemas.js so people get instant,
// specific messages; the server re-checks everything (the browser is never trusted).
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isTimeZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

function intIn(v, min, max, unit) {
  if (v === '' || v === null || v === undefined || Number.isNaN(Number(v))) return 'Enter a number';
  if (!Number.isInteger(Number(v))) return `Use whole ${unit}`;
  if (Number(v) < min) return min === 0 ? 'Cannot be negative' : `At least ${min} ${unit}`;
  if (Number(v) > max) return `At most ${max} ${unit}`;
  return null;
}

/** settings -> { 'businessHours.end': 'message', ... } (empty object = valid). */
export function validateSettings(s) {
  const e = {};
  const name = (s.name ?? '').trim();
  if (name.length < 2) e.name = 'Enter your organization name';
  else if (name.length > 80) e.name = 'Use 80 characters or fewer';
  if (!isTimeZone(s.timezone)) e.timezone = 'Choose a valid time zone';
  if (!HHMM.test(s.businessHours?.start ?? '')) e['businessHours.start'] = 'Use a 24-hour time like 09:00';
  if (!HHMM.test(s.businessHours?.end ?? '')) e['businessHours.end'] = 'Use a 24-hour time like 17:00';
  else if (!e['businessHours.start'] && s.businessHours.end <= s.businessHours.start) e['businessHours.end'] = 'Closing time must be after opening time';
  if (!s.workingDays?.length) e.workingDays = 'Pick at least one working day';
  const rules = [
    ['defaultDurationMinutes', 5, 480, 'minutes'], ['bufferMinutes', 0, 120, 'minutes'],
    ['minNoticeHours', 0, 720, 'hours'], ['maxAdvanceDays', 1, 730, 'days'], ['reminderHoursBefore', 0, 168, 'hours'],
  ];
  for (const [k, min, max, unit] of rules) { const m = intIn(s[k], min, max, unit); if (m) e[k] = m; }
  if (!/^#[0-9a-fA-F]{6}$/.test(s.brandColor ?? '')) e.brandColor = 'Use a hex colour like #0E3B43';
  return e;
}

/** Order-independent comparison, so "same settings" never depends on key order. */
export const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const sameSettings = (a, b) => stable(a) === stable(b);
