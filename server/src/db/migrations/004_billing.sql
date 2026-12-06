-- 004: Week 3. Stripe billing: customers, subscriptions, invoices, webhook event log.

ALTER TABLE tenants ADD COLUMN stripe_customer_id text UNIQUE;

-- ------------------------------------------------------------ subscriptions
-- One current subscription per tenant. Its source of truth is Stripe; this row is our
-- webhook-maintained copy so the app never has to call Stripe to render a page.
CREATE TABLE subscriptions (
  tenant_id              uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  stripe_subscription_id text NOT NULL UNIQUE,
  stripe_item_id         text,
  stripe_price_id        text,
  plan                   text CHECK (plan IN ('free', 'pro', 'enterprise')),
  interval               text CHECK (interval IN ('month', 'year')),
  status                 text NOT NULL,        -- active | trialing | past_due | canceled | incomplete | unpaid ...
  cancel_at_period_end   boolean NOT NULL DEFAULT false,
  current_period_end     timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER subscriptions_updated BEFORE UPDATE ON subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ----------------------------------------------------------------- invoices
CREATE TABLE invoices (
  id                     text PRIMARY KEY,     -- Stripe invoice id (in_...)
  tenant_id              uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  stripe_subscription_id text,
  number                 text,
  status                 text NOT NULL,        -- draft | open | paid | void | uncollectible
  currency               text NOT NULL,
  total                  integer NOT NULL,     -- minor units (cents)
  amount_due             integer NOT NULL,
  amount_paid            integer NOT NULL,
  billing_reason         text,
  description            text,
  hosted_invoice_url     text,
  invoice_pdf            text,
  period_start           timestamptz,
  period_end             timestamptz,
  created_at             timestamptz NOT NULL,  -- when Stripe created it
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invoices_tenant_created_idx ON invoices (tenant_id, created_at DESC);
CREATE TRIGGER invoices_updated BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------ webhook log
-- Global (events arrive BEFORE we know the tenant), so app_user gets NO direct access.
-- All access goes through the narrow SECURITY DEFINER functions below.
CREATE TABLE stripe_events (
  id           text PRIMARY KEY,               -- Stripe event id (evt_...): the idempotency key
  type         text NOT NULL,
  status       text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'processed', 'failed')),
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text,
  received_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
ALTER TABLE stripe_events ENABLE ROW LEVEL SECURITY;   -- no policy => deny everyone but the owner
REVOKE ALL ON stripe_events FROM app_user;

-- ---------------------------------------------------- tenant isolation (RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON subscriptions, invoices TO app_user;

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subscriptions
  USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());

-- --------------------------------------------- webhook helper functions
-- Claim an event. Runs INSIDE the handler's transaction and keeps a row lock until it commits,
-- so two simultaneous deliveries of the same event cannot both be processed.
CREATE FUNCTION stripe_event_begin(p_id text, p_type text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s text;
BEGIN
  INSERT INTO stripe_events (id, type) VALUES (p_id, p_type) ON CONFLICT (id) DO NOTHING;
  SELECT status INTO s FROM stripe_events WHERE id = p_id FOR UPDATE;
  IF s = 'processed' THEN RETURN 'duplicate'; END IF;
  UPDATE stripe_events SET status = 'processing', attempts = attempts + 1 WHERE id = p_id;
  RETURN 'process';
END $$;

CREATE FUNCTION stripe_event_done(p_id text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE stripe_events SET status = 'processed', processed_at = now(), last_error = NULL WHERE id = p_id
$$;

-- Called AFTER a failed transaction rolled back, so the failure is still recorded for debugging.
CREATE FUNCTION stripe_event_failed(p_id text, p_type text, p_error text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO stripe_events (id, type, status, attempts, last_error)
  VALUES (p_id, p_type, 'failed', 1, left(p_error, 500))
  ON CONFLICT (id) DO UPDATE
    SET status = 'failed', attempts = stripe_events.attempts + 1, last_error = EXCLUDED.last_error
$$;

CREATE FUNCTION tenant_id_for_stripe_customer(p_customer text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM tenants WHERE stripe_customer_id = p_customer
$$;

REVOKE ALL ON FUNCTION stripe_event_begin(text, text), stripe_event_done(text),
  stripe_event_failed(text, text, text), tenant_id_for_stripe_customer(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION stripe_event_begin(text, text), stripe_event_done(text),
  stripe_event_failed(text, text, text), tenant_id_for_stripe_customer(text) TO app_user;

-- A tenant's plan is now derived from its Stripe subscription. Nobody has one yet.
UPDATE tenants SET plan = 'free';
