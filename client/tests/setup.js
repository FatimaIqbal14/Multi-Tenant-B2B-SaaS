import { configure } from '@testing-library/react';

// Pages load data asynchronously; give findBy*/waitFor room when the machine is busy (CI, parallel test files).
configure({ asyncUtilTimeout: 6000 });

// Route relative /api calls to the real API and keep the session cookie like a browser would.
let cookie = '';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const res = await realFetch(`http://localhost:4000${url}`, { ...opts, headers: { ...(opts.headers || {}), ...(cookie && { Cookie: cookie }) } });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
  return res;
};
globalThis.__resetCookie = () => { cookie = ''; };
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };

// The booking detail view opens a live-notes WebSocket. UI tests don't have one: use a socket that just never connects.
class MockWebSocket {
  constructor() { this.readyState = 0; this.binaryType = 'blob'; setTimeout(() => this.onclose?.({ code: 1006 }), 30); }
  send() {}
  close() { this.onclose = null; }
}
globalThis.WebSocket = MockWebSocket;
