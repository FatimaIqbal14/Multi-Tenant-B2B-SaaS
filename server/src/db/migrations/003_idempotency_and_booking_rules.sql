-- 003: Week 2. Idempotency keys + stricter booking rules.

CREATE TABLE idempotency_keys (
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key             text NOT NULL CHECK (char_length(key) BETWEEN 8 AND 200),
  user_id         uuid NOT NULL,
  request_hash    text NOT NULL,          -- SHA-256 of method + path + normalised body
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, key)            -- the unique index that makes concurrent duplicates wait
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (tenant_id, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO app_user;
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON idempotency_keys
  USING (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());

-- The API validates this too; the database is the last line of defence.
ALTER TABLE bookings ADD CONSTRAINT bookings_max_duration CHECK (ends_at - starts_at <= interval '24 hours');
CREATE INDEX bookings_tenant_status_idx ON bookings (tenant_id, status);
