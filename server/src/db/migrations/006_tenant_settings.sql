-- 006_tenant_settings.sql  |  Week 5: configurable, cacheable tenant settings
--
-- The values live in the existing tenants.settings jsonb column (plus tenants.timezone).
-- settings_version is bumped on every settings write. It gives us:
--   * optimistic locking  (two admins editing at once: the second save gets 409 instead of overwriting), and
--   * a cheap way for tests and the UI to tell which version of the settings they are looking at.
-- No new grants are needed: app_user already has table-level UPDATE on tenants, and RLS still applies.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS settings_version integer NOT NULL DEFAULT 1;
