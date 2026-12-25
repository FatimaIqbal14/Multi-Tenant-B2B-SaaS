import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Local (non-Docker) runs: load the repo-root .env. In Docker the variables are
// injected by Compose, and dotenv never overrides variables that already exist.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../../.env') });

// Blank values in .env ("STRIPE_SECRET_KEY=") count as "not set".
const optional = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  // Runtime connection: restricted role, subject to RLS.
  DATABASE_URL: z.string().url(),
  // Migration/seed connection: owner role. Never used by request handlers.
  DATABASE_ADMIN_URL: z.string().url(),
  APP_DB_PASSWORD: z.string().min(8, 'APP_DB_PASSWORD must be at least 8 characters'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),

  // Operations (Week 6).
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
  INSTANCE_ID: z.string().max(64).default(() => `${os.hostname()}-${process.pid}`),
  // How many reverse proxies sit in front of the API (1 behind the bundled nginx). Needed to see real client IPs.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  // Default: secure cookies in production. Set to false ONLY to try a production build over plain http on localhost.
  COOKIE_SECURE: optional(z.enum(['true', 'false'])),
  // There is no email provider yet, so the reset link is written to the log. Off by default in production: it is a secret.
  LOG_RESET_LINKS: optional(z.enum(['true', 'false'])),
  // Rate limits (defaults are strict in production and roomy in development, so test runs are not throttled).
  AUTH_RATE_LIMIT: optional(z.coerce.number().int().positive()),         // per IP, per 15 minutes
  BOOKING_RATE_LIMIT: optional(z.coerce.number().int().positive()),      // per user, per minute

  // Stripe (Week 3). Optional so the rest of the app still runs without billing configured.
  STRIPE_SECRET_KEY: optional(z.string().regex(/^(sk|rk|rkcs)_(test|live)_\w+$/, 'must look like sk_test_... or rkcs_test_... (Stripe Dashboard > Developers > API keys, or `stripe sandbox create`)')),
  STRIPE_WEBHOOK_SECRET: optional(z.string().regex(/^whsec_\w+$/, 'must look like whsec_... (printed by `stripe listen`)')),
  // Redis cache (Week 5). Optional: without it the app reads settings straight from PostgreSQL.
  REDIS_URL: optional(z.string().regex(/^rediss?:\/\//, 'must look like redis://localhost:6379 (use rediss:// for TLS)')),
  SETTINGS_CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(300),

  STRIPE_PORTAL_CONFIGURATION_ID: optional(z.string().regex(/^bpc_\w+$/, 'must look like bpc_... (printed by `npm run stripe:setup`)')),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('\n❌ Invalid environment variables:\n');
  for (const issue of parsed.error.issues) {
    console.error(`  • ${issue.path.join('.')}: ${issue.message}`);
  }
  console.error('\nCopy .env.example to .env and fill in the missing values.\n');
  process.exit(1);
}

const production = parsed.data.NODE_ENV === 'production';
const flag = (value, fallback) => (value === undefined ? fallback : value === 'true');

export const env = {
  ...parsed.data,
  COOKIE_SECURE: flag(parsed.data.COOKIE_SECURE, production),
  LOG_RESET_LINKS: flag(parsed.data.LOG_RESET_LINKS, !production),
  AUTH_RATE_LIMIT: parsed.data.AUTH_RATE_LIMIT ?? (production ? 60 : 1000),
  BOOKING_RATE_LIMIT: parsed.data.BOOKING_RATE_LIMIT ?? (production ? 60 : 1000),
};
