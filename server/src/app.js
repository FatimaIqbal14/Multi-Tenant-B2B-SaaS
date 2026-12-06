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

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'database unreachable' });
  }
});
app.use('/api/auth', authRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/billing', billingRoutes);
app.use(notFound);
app.use(errorHandler);
