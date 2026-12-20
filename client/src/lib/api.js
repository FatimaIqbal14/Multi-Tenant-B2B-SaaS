export class ApiError extends Error {
  constructor(status, message, { fields, code, requestId } = {}) {
    super(message);
    this.status = status;
    this.fields = fields ?? {};
    this.code = code ?? 'ERROR';
    this.requestId = requestId;
  }
  /** Worth offering a "Retry" button for: the problem is probably temporary. */
  get isTransient() {
    if (this.code.startsWith('BILLING_NOT')) return false;      // a setup problem, not a blip
    return this.status === 0 || this.status >= 500 || this.status === 429;
  }
}

const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function backoffMs(attempt, retryAfter) {
  const asked = Number(retryAfter);
  if (asked > 0 && asked <= 5) return asked * 1000;                     // honour a short Retry-After
  return Math.min(400 * 2 ** (attempt - 1), 3000) + Math.random() * 150; // 0.4s, 0.8s, 1.6s (+ jitter)
}

/**
 * fetch wrapper:
 *  - sends the session cookie, parses the standard error shape into ApiError
 *  - retries network failures and 429/502/503/504 with exponential backoff
 *  - retries ONLY when it is safe: GET/PATCH/PUT/DELETE, or a POST that carries an Idempotency-Key
 *  - emits "auth:expired" on a 401 outside /auth so the app can send people back to sign in
 */
async function request(path, { method = 'GET', body, headers = {}, onRetry, maxAttempts = 4 } = {}) {
  const safeToRetry = method !== 'POST' || Boolean(headers['Idempotency-Key']);
  const attempts = safeToRetry ? maxAttempts : 1;

  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(`/api${path}`, {
        method,
        credentials: 'include',
        headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      if (attempt < attempts) { onRetry?.(attempt + 1, attempts); await sleep(backoffMs(attempt)); continue; }
      throw new ApiError(0, 'Can’t reach the server. Check your connection and try again.', { code: 'NETWORK_ERROR' });
    }

    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;

    const notConfigured = String(data.error?.code ?? '').startsWith('BILLING_NOT');   // retrying can't fix missing keys
    if (RETRYABLE_STATUS.has(res.status) && attempt < attempts && !notConfigured) {
      onRetry?.(attempt + 1, attempts);
      await sleep(backoffMs(attempt, res.headers.get('Retry-After')));
      continue;
    }
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('auth:expired'));
    const e = data.error ?? {};
    throw new ApiError(res.status, e.message ?? 'Something went wrong.', { fields: e.fields, code: e.code, requestId: e.requestId });
  }
}

/** Turn any error into a short title + helpful message for toasts and inline states. */
export function describeError(err) {
  if (!(err instanceof ApiError)) return { title: 'Something went wrong', message: 'Please try again.' };
  if (err.status === 0) return { title: 'You appear to be offline', message: 'We tried several times and couldn’t reach the server.' };
  if (err.code.startsWith('BILLING_NOT')) return { title: 'Billing isn’t set up yet', message: err.message };
  if (err.status === 402) return { title: 'Your card was declined', message: err.message };
  if (err.status >= 500) return { title: 'Something went wrong on our side', message: err.requestId ? `Reference: ${err.requestId.slice(0, 8)}` : 'Please try again.' };
  if (err.status === 429) return { title: 'Too many requests', message: 'Wait a moment and try again.' };
  if (err.code === 'EDIT_CONFLICT') return { title: 'Someone else saved first', message: err.message };
  if (err.status === 403) return { title: 'You don’t have permission', message: err.message };
  if (err.status === 404) return { title: 'Not found', message: err.message };
  return { title: 'Couldn’t save', message: err.message };
}

export const api = {
  // auth
  onboard: (b) => request('/auth/onboard', { method: 'POST', body: b }),
  register: (b) => request('/auth/register', { method: 'POST', body: b }),
  login: (b) => request('/auth/login', { method: 'POST', body: b }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  forgot: (b) => request('/auth/forgot-password', { method: 'POST', body: b }),
  reset: (b) => request('/auth/reset-password', { method: 'POST', body: b }),
  slugAvailable: (slug) => request(`/tenants/slug-available/${encodeURIComponent(slug)}`),
  resolveTenant: (slug) => request(`/tenants/resolve/${encodeURIComponent(slug)}`),

  // bookings
  listBookings: (params = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
    return request(`/bookings?${qs}`);
  },
  getBooking: (id) => request(`/bookings/${id}`),
  createBooking: (body, idempotencyKey, opts) =>
    request('/bookings', { method: 'POST', body, headers: { 'Idempotency-Key': idempotencyKey }, ...opts }),
  updateBooking: (id, body, opts) => request(`/bookings/${id}`, { method: 'PATCH', body, ...opts }),
  deleteBooking: async (id, opts) => {
    try { await request(`/bookings/${id}`, { method: 'DELETE', ...opts }); }
    catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; } // already gone (e.g. a retry after success) = done
  },

  // billing (owner/admin only; the server enforces it)
  getPlans: () => request('/billing/plans'),
  getBilling: () => request('/billing'),
  getInvoices: () => request('/billing/invoices'),
  startCheckout: (body, key) => request('/billing/checkout', { method: 'POST', body, headers: { 'Idempotency-Key': key } }),
  changePlan: (body, key, opts) => request('/billing/change-plan', { method: 'POST', body, headers: { 'Idempotency-Key': key }, ...opts }),
  resumePlan: () => request('/billing/resume', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }),
  openPortal: () => request('/billing/portal', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }),
  syncBilling: () => request('/billing/sync', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }),

  // tenant settings (Week 5). Reading is open to every member; saving and the cache controls are owner/admin only.
  getSettings: (opts) => request('/settings', opts),
  saveSettings: (body, opts) => request('/settings', { method: 'PATCH', body, ...opts }),
  getCacheStatus: (opts) => request('/settings/cache-status', opts),
  purgeSettingsCache: () => request('/settings/cache/purge', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } }),
};

/** acme.localhost:5173 or acme.slotwise.app -> "acme". Plain localhost -> null. */
export function slugFromHostname(host = window.location.hostname) {
  const parts = host.split('.');
  const isLocal = parts[parts.length - 1] === 'localhost';
  const sub = isLocal ? (parts.length > 1 ? parts[0] : null) : (parts.length > 2 ? parts[0] : null);
  return sub && sub !== 'www' ? sub : null;
}
