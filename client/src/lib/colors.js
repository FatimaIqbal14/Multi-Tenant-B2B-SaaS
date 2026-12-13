// Same palette and hash as server/src/realtime/server.js, so you always see yourself in the colour others see.
const COLORS = ['#E8590C', '#2F9E44', '#1971C2', '#9C36B5', '#C2255C', '#0B7285', '#F08C00', '#5F3DC4'];
export const colorFor = (userId) => COLORS[[...userId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
