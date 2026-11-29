// All times are shown in the viewer's local timezone. The API stores and returns UTC (ISO 8601).
export const pad = (n) => String(n).padStart(2, '0');
export const toDateInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toTimeInput = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const combine = (date, time) => new Date(`${date}T${time}`);
export const dayKey = (d) => toDateInput(new Date(d));
export const sameDay = (a, b) => dayKey(a) === dayKey(b);

export const fmtTime = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const fmtTimeRange = (a, b) => `${fmtTime(a)} – ${fmtTime(b)}`;
export const fmtDate = (d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) =>
  new Date(d).toLocaleDateString([], opts);
export const fmtMonth = (d) => d.toLocaleDateString([], { month: 'long', year: 'numeric' });

export function fmtDuration(a, b) {
  const mins = Math.round((new Date(b) - new Date(a)) / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return [h && `${h} hr`, m && `${m} min`].filter(Boolean).join(' ') || '0 min';
}

/** 6 weeks x 7 days starting on a Monday, covering the month of `cursor`. */
export function monthGrid(cursor) {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;               // Monday = 0
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}
