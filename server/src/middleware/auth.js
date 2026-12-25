import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { HttpError } from '../lib/httpError.js';

export const COOKIE = 'slotwise_session';

export function issueSession(res, user) {
  const token = jwt.sign({ sub: user.id, tid: user.tenant_id, role: user.role }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
  });
  const { exp } = jwt.decode(token);
  res.cookie(COOKIE, token, {
    httpOnly: true,                       // JavaScript in the browser can't read it (XSS defence)
    sameSite: 'lax',                      // basic CSRF defence
    secure: env.COOKIE_SECURE,
    maxAge: exp * 1000 - Date.now(),        // the cookie lives exactly as long as the token inside it
  });
}

export function requireAuth(req, _res, next) {
  try {
    const payload = jwt.verify(req.cookies[COOKIE] ?? '', env.JWT_SECRET);
    req.auth = { userId: payload.sub, tenantId: payload.tid, role: payload.role };
    next();
  } catch {
    next(new HttpError(401, 'Please sign in to continue.'));
  }
}
