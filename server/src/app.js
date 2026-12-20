import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import authRoutes from './routes/auth.js';
import tenantRoutes from './routes/tenants.js';
import bookingRoutes from './routes/bookings.js';
import billingRoutes from './routes/billing.js';
import settingsRoutes from './routes/settings.js';
import { cacheStatus } from './cache/redis.js';
import { stripeWebhook } from './routes/webhooks.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { pool } from './db/pool.js';

export const app = express();

// Request id: returned in X-Request-Id and in every error body, so a support ticket can be traced in the logs.
app.use((req, res, next) => {
  req.id = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  const start = Date.now();
  res.on('finish', () => console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms [${req.id.slice(0, 8)}]`));
  next();
});

app.use(helmet());
app.use(cors({
  origin: env.CLIENT_ORIGIN,
  credentials: true,
  allowedHeaders: ['Content-Type', 'Idempotency-Key', 'Stripe-Signature'],
  exposedHeaders: ['Idempotent-Replayed', 'X-Request-Id'],
}));
// Stripe signs the RAW request body, so this route must come before express.json().
app.post('/api/webhooks/stripe', ...stripeWebhook);

app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// Health = can we serve requests? PostgreSQL is required; Redis is an optimisation, so a Redis outage reports
// "degraded" but still answers 200 (a load balancer must not pull a working API out of rotation because the cache is down).
app.get('/api/health', async (_req, res) => {
  const cache = cacheStatus();
  try {
    await pool.query('SELECT 1');
    res.json({ status: cache === 'down' ? 'degraded' : 'ok', database: 'up', cache });
  } catch {
    res.status(503).json({ status: 'database unreachable', database: 'down', cache });
  }
});
app.use('/api/auth', authRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/settings', settingsRoutes);
app.use(notFound);
app.use(errorHandler);
