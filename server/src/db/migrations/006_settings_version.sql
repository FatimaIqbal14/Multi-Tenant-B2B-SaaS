-- 006_settings_version.sql  |  Week 5: versioned tenant settings
--
-- Tenant settings already live in tenants.settings (jsonb) + tenants.timezone. Week 5 caches them in Redis,
-- and a cache needs a cheap way to answer "is this copy still the newest one?". That is what this column is:
--   * every settings write bumps it by exactly 1 (inside the same transaction as the write),
--   * the cache refuses to overwrite a newer cached copy with an older one (stops stale-populate races),
--   * the admin UI sends the version it loaded as `expectedVersion`, so two admins can't silently overwrite each other.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS settings_version integer NOT NULL DEFAULT 1 CHECK (settings_version >= 1);
