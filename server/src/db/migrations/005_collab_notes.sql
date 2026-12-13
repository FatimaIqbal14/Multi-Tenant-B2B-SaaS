-- 005: Week 4. Real-time collaborative notes.

-- Optimistic concurrency for the structured fields (title, time, status...): every PATCH bumps it.
-- Adding a column with a constant default is a metadata-only change in PostgreSQL 11+ (no table rewrite, no long lock).
ALTER TABLE bookings ADD COLUMN version integer NOT NULL DEFAULT 1;

-- The Yjs (CRDT) document behind each booking's notes. `bookings.notes` always holds a plain-text snapshot of it,
-- so list views, search and the REST API keep working without knowing anything about Yjs.
CREATE TABLE booking_note_docs (
  booking_id uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  state      bytea NOT NULL,                  -- Y.encodeStateAsUpdate(doc)
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, booking_id) REFERENCES bookings (tenant_id, id) ON DELETE CASCADE
);

GRANT SELECT, INSERT, UPDATE, DELETE ON booking_note_docs TO app_user;
ALTER TABLE booking_note_docs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON booking_note_docs
  USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());
