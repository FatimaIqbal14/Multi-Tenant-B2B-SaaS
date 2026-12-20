import dotenv from 'dotenv';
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

  // Redis cache (Week 5). Optional: without REDIS_URL the API runs exactly as before, reading settings from PostgreSQL.
  REDIS_URL: optional(z.string().regex(/^rediss?:\/\//, 'must start with redis:// or rediss://')),
  SETTINGS_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(86400).default(300),

  // Stripe (Week 3). Optional so the rest of the app still runs without billing configured.
  STRIPE_SECRET_KEY: optional(z.string().regex(/^(sk|rk|rkcs)_(test|live)_\w+$/, 'must look like sk_test_... or rkcs_test_... (Stripe Dashboard > Developers > API keys, or `stripe sandbox create`)')),
  STRIPE_WEBHOOK_SECRET: optional(z.string().regex(/^whsec_\w+$/, 'must look like whsec_... (printed by `stripe listen`)')),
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

export const env = parsed.data;
