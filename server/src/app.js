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
import { stripeWebhook } from './routes/webhooks.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { requestLog } from './ops/requestLog.js';
import { health, ready } from './ops/health.js';

export const app = express();

app.disable('x-powered-by');
if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);
app.use(requestLog);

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

app.get(['/health', '/api/health'], health);
app.get(['/ready', '/api/ready'], ready);
app.use('/api/auth', authRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/settings', settingsRoutes);
app.use(notFound);
app.use(errorHandler);
