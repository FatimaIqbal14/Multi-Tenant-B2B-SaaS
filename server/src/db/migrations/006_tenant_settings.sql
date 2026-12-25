-- 006: Week 5. Versioned tenant settings (the data the Redis cache serves).
-- `tenants.settings` (jsonb) already exists; the booking rules live in it. These columns add a version
-- (used for optimistic concurrency AND for cache coherency: the cache never replaces a newer version with an older one)
-- and a "last changed by" trail. Constant defaults are metadata-only changes in PostgreSQL 11+ (no rewrite, no long lock).
-- IF NOT EXISTS: an earlier draft of Week 5 shipped `006_settings_version.sql`, which already added the first column
-- on some machines.
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS settings_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS settings_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS settings_updated_by_name text;

ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_settings_is_object;
ALTER TABLE tenants ADD CONSTRAINT tenants_settings_is_object CHECK (jsonb_typeof(settings) = 'object');
