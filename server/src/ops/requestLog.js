import crypto from 'node:crypto';
import { logger } from './logger.js';

const PROBES = new Set(['/health', '/ready', '/api/health', '/api/ready']);

/**
 * Request id (returned in X-Request-Id and in every error body) + one log line per finished request.
 * Only the PATH is logged: query strings can contain client names typed into the search box.
 */
export function requestLog(req, res, next) {
  req.id = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  req.log = logger.child({ requestId: req.id });
  const start = process.hrtime.bigint();
  const path = req.originalUrl.split('?')[0];
  res.on('finish', () => {
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : PROBES.has(path) ? 'debug' : 'info';
    req.log[level]({
      method: req.method, path, status: res.statusCode,
      durationMs: Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10,
      ...(req.auth && { tenantId: req.auth.tenantId, userId: req.auth.userId }),
    }, 'request');
  });
  next();
}
