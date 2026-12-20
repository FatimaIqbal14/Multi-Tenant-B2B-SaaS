# Slotwise — Multi-Tenant SaaS Booking Platform

A multi-tenant booking platform where every organization gets its own private calendar, enforced **by the database itself** with PostgreSQL Row-Level Security.

> **Status: Week 5 of the internship track: Advanced Caching (Redis) & Settings UI ✅** (Week 1: Architecture & Multi-Tenant Schema ✅ · Week 2: Booking APIs & Calendar UI ✅ · Week 3: Payments, Webhooks & Pricing UI ✅ · Week 4: Real-Time Collaboration & Presence ✅)

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS 3, React Router, Zod |
| Backend | Node.js 20, Express 4, Zod, JWT (httpOnly cookie), bcrypt |
| Database | PostgreSQL 16 with Row-Level Security |
| Payments | Stripe (Checkout, Billing, Customer Portal, Webhooks) |
| Real-time | WebSockets (`ws`) + Yjs CRDT + awareness (presence) |
| Cache | Redis 7 (`ioredis`), cache-aside with invalidation and graceful degradation |
| Infrastructure | Docker Compose |

---

## Table of contents
1. [Week 1 deliverables](#week-1-deliverables)
   - [Week 2 deliverables](#week-2-deliverables)
   - [Week 3 deliverables](#week-3-deliverables)
   - [Week 4 deliverables](#week-4-deliverables)
   - [Week 5 deliverables](#week-5-deliverables)
2. [Quick start (Docker, one command)](#quick-start-docker-one-command)
3. [Running without Docker (installing PostgreSQL)](#running-without-docker)
4. [Architecture & tenant isolation](#architecture--tenant-isolation)
5. [ERD](#erd)
6. [Verifying isolation](#verifying-isolation)
7. [Authentication UI](#authentication-ui)
8. [Booking APIs (Week 2)](#booking-apis-week-2): [idempotency](#idempotency-how-retries-never-double-book) · [error schema](#error-response-schema) · [reference](#api-reference) · [Postman](#postman--insomnia-collection)
9. [Booking calendar UI (Week 2)](#booking-calendar-ui-week-2)
10. [Payments, webhooks and billing UI (Week 3)](#payments-webhooks-and-billing-ui-week-3): [Stripe setup](#stripe-setup-10-minutes) · [webhooks](#webhook-reliability) · [UI](#billing-ui)
11. [Real-time collaborative notes (Week 4)](#real-time-collaborative-notes-week-4): [try it](#try-it-in-two-browsers) · [conflicts](#how-conflicts-are-handled) · [security](#security) · [saving](#saving-and-persistence) · [offline](#reconnection-and-offline-handling)
12. [Redis caching and the Settings page (Week 5)](#redis-caching-and-the-settings-page-week-5): [what I built](#what-i-built) · [try it](#try-it-cache-states-and-an-outage) · [how it works](#how-the-cache-works) · [degradation](#graceful-degradation) · [settings API](#settings-api) · [UI](#settings-page-ui) · [limits](#limits-and-honest-notes)
13. [Testing](#testing)
14. [Environment variables](#environment-variables)
15. [Seed data](#seed-data)
16. [Project structure](#project-structure)
17. [Design decisions](#design-decisions)
18. [Troubleshooting](#troubleshooting)
19. [Roadmap](#roadmap)

---

## Week 1 deliverables

| Requirement | Status | Where |
|---|---|---|
| Project initialised (React + Express) | ✅ | `client/`, `server/` |
| `.env` validation with Zod | ✅ | `server/src/config/env.js` |
| Docker Compose with PostgreSQL | ✅ | `docker-compose.yml` |
| Schema: Tenants, Users, Roles, Bookings | ✅ | `server/src/db/migrations/001_init.sql` |
| Migration + seed scripts, realistic orgs | ✅ | `migrate.js`, `seed.js` (3 organizations) |
| Tenant isolation with RLS | ✅ | `002_rls.sql`, `withTenant()` in `pool.js` |
| Responsive auth UI: Onboarding, Login, Register, Password Reset | ✅ | `client/src/pages/` |
| Client-side form validation | ✅ | `lib/validation.js`, `lib/useForm.js` |
| README with Mermaid ERD + setup steps | ✅ | this file |

### Week 2 deliverables

| Requirement | Status | Where |
|---|---|---|
| Idempotent booking APIs (create / list / get / update / delete) | ✅ | `server/src/routes/bookings.js`, `lib/idempotency.js` |
| Strict Zod validation (unknown fields rejected, time rules, query params) | ✅ | `server/src/lib/bookingSchemas.js` |
| Standard error response schema | ✅ | `lib/httpError.js`, `middleware/errorHandler.js`, [docs below](#error-response-schema) |
| Postman / Insomnia collection | ✅ | `docs/postman/slotwise.postman_collection.json` |
| Booking calendar + list UI | ✅ | `client/src/pages/CalendarPage.jsx`, `BookingsListPage.jsx` |
| "Create Booking" form with client-side validation | ✅ | `components/BookingFormModal.jsx` |
| Frontend error handling: toasts + retry logic | ✅ | `lib/toast.jsx`, `lib/api.js` |
| Detail view, edit and delete flows | ✅ | `components/BookingDetailModal.jsx` |
| Mobile responsive | ✅ | sidebar → top bar + bottom tabs, bottom-sheet dialogs, dot calendar |

New in Week 2 on top of the brief: role-based edit/delete rules, per-request ids, and automated API (13 checks) and UI tests.

### Week 3 deliverables

| Requirement | Status | Where |
|---|---|---|
| Stripe backend integration for subscriptions | ✅ | `server/src/routes/billing.js` (Checkout, change plan, resume, portal, sync) |
| Secure webhook handler with signature verification | ✅ | `server/src/routes/webhooks.js` (raw body + `constructEvent`) |
| Duplicate webhook handling | ✅ | `stripe_events` table + `stripe_event_begin()` row lock, `server/src/billing/webhooks.js` |
| Retry logic | ✅ | failed events return `500` so Stripe redelivers; transient errors retried with backoff (`lib/retry.js`) |
| Pricing / plans page + Stripe Checkout flow | ✅ | `client/src/pages/PlansPage.jsx` |
| Billing history page (past invoices) | ✅ | `client/src/pages/BillingPage.jsx` |
| Plan upgrade / downgrade UI | ✅ | confirm dialog with proration explanation; downgrade to Free = cancel at period end |
| Webhook-driven state changes in the UI | ✅ | `lib/useBilling.js` polling, post-checkout confirmation, payment-failed banner, live sidebar badge |

### Week 5 deliverables

| Requirement | Status | Where |
|---|---|---|
| Integrate Redis using Docker and cache tenant-specific settings | ✅ | `docker-compose.yml` (`redis` service), `server/src/cache/redis.js`, `server/src/settings/service.js` |
| Cache invalidation strategy + tests asserting cache coherency | ✅ | invalidate-after-commit, TTL backstop, race and outage guards; `server/scripts/verify-cache.js` (24 checks) |
| Tenant admin settings page for the cached settings | ✅ | `client/src/pages/SettingsPage.jsx` (`/app/settings`, owners and admins) |
| Visual indicators for save state and cache status | ✅ | `client/src/components/CacheIndicators.jsx`: save-state line, source badge, live Redis pill, cache panel |
| Graceful degradation (database fallback) on backend **and** frontend | ✅ | backend: `cache/redis.js` + `settings/service.js`; frontend: `lib/useSettings.js` (3 layers) |

### Week 4 deliverables

| Requirement | Status | Where |
|---|---|---|
| Real-time multiplayer presence for booking notes (WebSockets) | ✅ | `server/src/realtime/` (`ws` server), `client/src/lib/useCollabNotes.js` |
| Collaborative notes UI: live typing indicators, presence avatars, auto-save status | ✅ | `client/src/components/CollaborativeNotes.jsx`, `PresenceAvatars.jsx` |
| Conflict handling (CRDT, the advanced option) | ✅ | Yjs for notes; optimistic locking (`version` / `expectedVersion`, `409 EDIT_CONFLICT`) for the other fields |
| Automatic reconnection and offline banners | ✅ | provider auto-reconnect with backoff, `ConnectionBanner.jsx`, in-panel banner, unsaved-work guards |
| Automated tests for multi-user broadcasting and state sync | ✅ | `server/scripts/verify-realtime.js` (15 checks over real WebSockets), `client/tests/notes.test.jsx`, `ytextBinding.test.js`, `provider.test.js`, `conflict.test.jsx` |

Also new: server-stamped presence identities (spoof-proof), origin and session checks on the WebSocket, a `saved` confirmation protocol that drives the *Saving… / All changes saved* label, and cleanup when a booking is deleted.

Also new in Week 3: `npm run stripe:setup` (creates products and prices in your own Stripe test account), a self-healing **sync** fallback for when webhooks can't reach a laptop, and 27 billing tests plus 4 billing UI tests.

Beyond the brief (Week 1): a runnable **isolation test suite** (`npm run test:isolation`) that attacks the database as a tenant and proves it holds.

---

## Quick start (Docker, one command)

**Prerequisite:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows/macOS) or Docker Engine + Compose plugin (Linux).

```bash
git clone <your-repo-url> slotwise
cd slotwise
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
docker compose up --build
```

On first start Compose will: start PostgreSQL → wait until healthy → create the restricted `app_user` role → run migrations → seed three organizations → start the API and the React dev server.

| Service | URL |
|---|---|
| Web app | http://localhost:5173 |
| API health | http://localhost:4000/api/health |
| PostgreSQL | `localhost:5432` |

Sign in with a seeded account (see [Seed data](#seed-data)), e.g. org `brightside-dental`, email `owner@brightside.test`, password `Password123!`.

Useful commands:

```bash
docker compose exec server npm run test:isolation   # prove tenant isolation
docker compose exec server npm run seed:reset       # wipe and re-seed
docker compose down -v                              # stop and DELETE the database volume
```

---

## Running without Docker

### 1. Install PostgreSQL 16

- **Windows:** download the installer from https://www.postgresql.org/download/windows/ . Keep the default port `5432`, set a password for the `postgres` user (remember it), and leave "pgAdmin" and "Command Line Tools" ticked.
- **macOS:** `brew install postgresql@16 && brew services start postgresql@16`
- **Ubuntu/Debian:** `sudo apt update && sudo apt install postgresql && sudo service postgresql start`

### 2. Create the database

```bash
psql -U postgres -c "CREATE DATABASE slotwise;"
```

### 3. Configure, install, migrate, seed, run

```bash
cp .env.example .env     # make DATABASE_ADMIN_URL's password match the one you chose for postgres

cd server
npm install
npm run setup            # migrate + seed
npm run dev              # API on :4000

# in a second terminal
cd client
npm install
npm run dev              # web app on :5173
```

---

## Architecture & tenant isolation

Slotwise uses the **shared database, shared schema** multi-tenancy model: all organizations live in the same tables, and every tenant-owned row carries a `tenant_id`. Isolation is enforced in three independent layers so that one mistake never exposes data:

```mermaid
flowchart LR
    B[Browser<br/>React app] -- "/api/* + httpOnly cookie" --> A[Express API]
    A -- "1. verify JWT -> tenantId" --> M[withTenant&#40;tenantId&#41;]
    M -- "2. BEGIN;<br/>set_config&#40;'app.current_tenant', id, true&#41;" --> P[(PostgreSQL)]
    P -- "3. RLS policy filters every row:<br/>tenant_id = app_current_tenant&#40;&#41;" --> M
    subgraph DB roles
      O[postgres owner<br/>migrations and seed only]
      U[app_user<br/>NOSUPERUSER NOBYPASSRLS<br/>API runtime]
    end
    P --- O
    P --- U
```

**Layer 1: Identity.** The JWT (httpOnly, `SameSite=Lax` cookie) carries the user's `tenantId`. The tenant is *never* taken from request bodies after login.

**Layer 2: Transaction-scoped context.** `withTenant()` opens a transaction and runs `set_config('app.current_tenant', …, true)`. The `true` makes it transaction-local, so the value cannot leak to the next request that reuses the pooled connection.

**Layer 3: Row-Level Security.** Each tenant table has a policy `tenant_id = app_current_tenant()` for reads *and* writes (`USING` + `WITH CHECK`). With no tenant context the function returns `NULL`, which matches no rows: the database fails **closed**.

Additional boundaries:

| Boundary | Mechanism |
|---|---|
| API cannot bypass RLS | Runtime connects as `app_user` (`NOSUPERUSER NOBYPASSRLS`); migrations use a different owner connection |
| Pre-login tenant lookup | `resolve_tenant(slug)` is a narrow `SECURITY DEFINER` function returning only `id, name, slug`, so no policy has to be loosened |
| Cross-tenant references | Composite foreign keys, e.g. `bookings(tenant_id, created_by) → users(tenant_id, id)`, make it impossible for a booking to point at another tenant's user |
| Email uniqueness | `UNIQUE (tenant_id, email)`: the same person can have accounts in two organizations |
| Roles | Per-tenant `roles` table (`owner`, `admin`, `member`) |
| Reset tokens | Stored as SHA-256 hashes, single-use, expire after 1 hour, and are tenant-scoped by RLS |

---

## ERD

```mermaid
erDiagram
    TENANTS ||--o{ ROLES : "defines"
    TENANTS ||--o{ USERS : "employs"
    TENANTS ||--o{ BOOKINGS : "owns"
    TENANTS ||--o{ PASSWORD_RESET_TOKENS : "scopes"
    TENANTS ||--o{ IDEMPOTENCY_KEYS : "scopes"
    BOOKINGS ||--o| BOOKING_NOTE_DOCS : "live notes"
    TENANTS ||--o| SUBSCRIPTIONS : "has one"
    TENANTS ||--o{ INVOICES : "billed"
    ROLES ||--o{ USERS : "assigned to"
    USERS ||--o{ BOOKINGS : "created_by"
    USERS ||--o{ PASSWORD_RESET_TOKENS : "requests"

    TENANTS {
        uuid id PK
        text name
        text slug UK "subdomain, globally unique"
        text plan "free | pro | enterprise"
        text timezone
        text stripe_customer_id UK "Week 3, set at first checkout"
        jsonb settings
        timestamptz created_at
        timestamptz updated_at
    }
    ROLES {
        uuid id PK
        uuid tenant_id FK "RLS"
        text name "owner | admin | member"
        text description
    }
    USERS {
        uuid id PK
        uuid tenant_id FK "RLS"
        uuid role_id FK "composite with tenant_id"
        text email "UNIQUE with tenant_id"
        text name
        text password_hash
        boolean is_active
        timestamptz last_login_at
    }
    BOOKINGS {
        uuid id PK
        uuid tenant_id FK "RLS"
        uuid created_by FK "composite with tenant_id"
        text title
        text client_name
        text client_email
        timestamptz starts_at
        timestamptz ends_at "CHECK ends_at gt starts_at"
        text status "pending | confirmed | cancelled"
        text notes "plain-text snapshot of the live document"
        integer version "optimistic concurrency, +1 per PATCH"
    }
    BOOKING_NOTE_DOCS {
        uuid booking_id PK
        uuid tenant_id FK "RLS"
        bytea state "Yjs CRDT document"
        timestamptz updated_at
    }
    SUBSCRIPTIONS {
        uuid tenant_id PK "RLS, one live subscription per tenant"
        text stripe_subscription_id UK
        text stripe_item_id
        text plan "free | pro | enterprise"
        text interval "month | year"
        text status "active | past_due | canceled ..."
        boolean cancel_at_period_end
        timestamptz current_period_end
    }
    INVOICES {
        text id PK "Stripe invoice id"
        uuid tenant_id FK "RLS"
        text number
        text status "paid | open | void | uncollectible"
        integer total "cents"
        text hosted_invoice_url
        text invoice_pdf
        timestamptz created_at
    }
    STRIPE_EVENTS {
        text id PK "evt_..., the idempotency key. NOT tenant-scoped, no direct access for app_user"
        text type
        text status "processing | processed | failed"
        integer attempts
        text last_error
    }
    IDEMPOTENCY_KEYS {
        uuid tenant_id PK "RLS, part of composite PK"
        text key PK "client-generated, 8-200 chars"
        uuid user_id
        text request_hash "SHA-256 of method, path, body"
        integer response_status
        jsonb response_body
        timestamptz created_at "purged after 24h"
    }
    PASSWORD_RESET_TOKENS {
        uuid id PK
        uuid tenant_id FK "RLS"
        uuid user_id FK "composite with tenant_id"
        text token_hash UK "SHA-256"
        timestamptz expires_at
        timestamptz used_at
    }
```

**Isolation boundary:** every table except `tenants` is scoped by `tenant_id`; `tenants` is scoped by its own `id`. All tenant-owned tables have RLS enabled. `stripe_events` is global (a webhook arrives before we know the tenant), so the runtime role has **no direct access** to it; it is reachable only through narrow `SECURITY DEFINER` functions.

---

## Verifying isolation

```bash
npm run test:isolation      # from server/ (or: docker compose exec server npm run test:isolation)
```

The script connects as the runtime `app_user` and checks:

1. The role is not a superuser and has no `BYPASSRLS`
2. With no tenant context, **every** table returns zero rows
3. Tenant A sees only its own bookings, users and roles
4. `WHERE tenant_id = <B>` from A's context returns nothing
5. A cannot `INSERT` a row for B (policy violation `42501`)
6. A cannot `UPDATE`/`DELETE` B's rows (0 rows affected)
7. Composite FK blocks a booking owned by A but created by B's user (`23503`)
8. Tenant context does not leak between pooled connections

Expected: `All 8 isolation checks passed ✅`

---

## Authentication UI

Built with Tailwind CSS, responsive from phone to desktop (the decorative panel collapses below `lg`). Every form validates **on the client with Zod** (on blur and on submit) and again **on the server**; server errors are mapped back onto the right field.

| Route | Screen | Highlights |
|---|---|---|
| `/onboarding` | Organization onboarding | 2 steps; address auto-suggested from the name; **live, debounced availability check** for the subdomain; creates tenant + roles + owner in one transaction |
| `/login` | Sign in | Org address, email, password (show/hide); one generic error for all failures to prevent enumeration |
| `/register` | Join your team | Creates a `member` inside an existing organization |
| `/forgot-password` | Request reset | Always shows the same success message |
| `/reset-password?org=…&token=…` | New password | Handles missing/expired/used tokens |
| `/app` | Signed-in placeholder | Proves the session; real dashboard arrives in Week 2 |

Subdomain behaviour: opening `http://brightside-dental.localhost:5173` pre-fills the organization address. In production this becomes real subdomain routing (`brightside-dental.slotwise.app`).

Accessibility: labelled inputs, `aria-invalid`/`aria-describedby`, error `role="alert"`, visible focus rings, reduced-motion respected.

---

## Booking APIs (Week 2)

All booking endpoints require the session cookie from `/auth/login` and run inside `withTenant()`, so RLS isolates tenants automatically. Request and response fields are camelCase; timestamps are ISO 8601 UTC.

### Idempotency: how retries never double-book

Networks fail *after* the server has done the work: the booking is saved, the response is lost, the client retries, and now there are two bookings. `POST /bookings` therefore **requires an `Idempotency-Key` header** (any unique string, e.g. a UUID).

```mermaid
sequenceDiagram
    participant C as Client
    participant S as API
    participant DB as PostgreSQL
    C->>S: POST /bookings  (Idempotency-Key: K)
    S->>DB: BEGIN; INSERT key K ... ON CONFLICT DO NOTHING
    S->>DB: INSERT booking; UPDATE key K with response
    DB-->>S: COMMIT
    S--xC: response lost (timeout)
    C->>S: retry POST /bookings  (same key K)
    S->>DB: INSERT key K -> conflict, load stored response
    S-->>C: 201 same booking + Idempotent-Replayed: true
```

| Situation | Result |
|---|---|
| First request with key `K` | Creates the booking, stores the response, **201** |
| Retry, same key, same body | **Replays** the stored response (`Idempotent-Replayed: true`); nothing new is created |
| Same key, different body | **422** `IDEMPOTENCY_KEY_REUSED` (the client has a bug; never silently return the wrong booking) |
| Same key used by 8 requests at once | The unique index makes the others wait for the first to commit, then replay: **exactly one booking** |
| First attempt failed (e.g. validation) | Whole transaction rolls back **including the key**, so a corrected retry works |
| Header missing / malformed | **400** `IDEMPOTENCY_KEY_REQUIRED` / `IDEMPOTENCY_KEY_INVALID` |

The key row and the booking are written in **one transaction**, so either both exist or neither does. Keys are scoped per tenant (RLS) and purged after 24 hours. `PATCH` is idempotent by nature (same body, same final state), and `DELETE` returns `404` once the booking is gone, which the client treats as success.

### Error response schema

Every error, from every endpoint, has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please fix the highlighted fields.",
    "fields": { "endsAt": "End time must be after the start time" },
    "requestId": "6f0c2a54-3c1e-4c43-9d57-6d8a6f1b2f77"
  }
}
```

`fields` is present only for field-level problems. `requestId` is also sent in the `X-Request-Id` header and printed in the server log, so any error can be traced.

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_INVALID`, `INVALID_TOKEN`, `INVALID_SIGNATURE` | Malformed request / bad webhook signature |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` | Not signed in / wrong credentials |
| 403 | `FORBIDDEN` | Signed in but not allowed (e.g. a member editing someone else's booking) |
| 404 | `NOT_FOUND` | Missing, **or belongs to another tenant** (deliberately indistinguishable) |
| 402 | `CARD_ERROR` | Stripe declined a card |
| 409 | `CONFLICT`, `EDIT_CONFLICT`, `ALREADY_SUBSCRIBED`, `NO_SUBSCRIPTION`, `NO_CUSTOMER` | Conflict with current state (`EDIT_CONFLICT`: someone saved this booking first) |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 100 KB |
| 422 | `VALIDATION_ERROR`, `IDEMPOTENCY_KEY_REUSED` | Valid JSON, invalid content |
| 429 | `RATE_LIMITED` | Too many auth attempts |
| 500 | `INTERNAL_ERROR`, `WEBHOOK_PROCESSING_FAILED` | Unexpected; details are logged, never leaked |
| 502 | `UPSTREAM_ERROR` | Stripe is having trouble (the UI offers Retry) |
| 503 | `BILLING_NOT_CONFIGURED`, `BILLING_NOT_SET_UP` | Stripe keys missing / `stripe:setup` not run |

### Validation rules

Schemas are **strict**: unknown fields are rejected (`"tenant_id": "Unknown field"`), which blocks mass-assignment attacks.

| Field | Rule |
|---|---|
| `title`, `clientName` | 2–120 characters, trimmed |
| `clientEmail` | optional, valid email (empty string becomes `null`) |
| `startsAt`, `endsAt` | ISO 8601 with offset; `endsAt` after `startsAt`; at most 24 hours long (also a database `CHECK`) |
| `status` | `pending` \| `confirmed` (default) \| `cancelled` |
| `notes` | up to 2,000 characters |

### Permissions

| Role | Create | Edit / delete |
|---|---|---|
| `owner`, `admin` | ✅ | any booking in their organization |
| `member` | ✅ | only bookings they created (otherwise `403`) |

### API reference

Base URL `/api`. 

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | – | API + database liveness |
| GET | `/tenants/slug-available/:slug` | – | `{ available }` for onboarding |
| GET | `/tenants/resolve/:slug` | – | Public name/slug of an org |
| POST | `/auth/onboard` | – | Create organization + owner, sign in (201) |
| POST | `/auth/register` | – | Join an org as `member` (201) |
| POST | `/auth/login` | – | Sign in, sets session cookie |
| POST | `/auth/logout` | – | Clears cookie (204) |
| GET | `/auth/me` | cookie | Current user + tenant |
| POST | `/auth/forgot-password` | – | Creates reset token (link logged in dev) |
| POST | `/auth/reset-password` | – | Consumes token, sets new password |
| GET | `/bookings` | cookie | List. Query: `from`, `to` (overlap window), `status`, `q` (title/client search), `page`, `limit` (max 200), `order`. Returns `{ data, meta: { total, page, limit, totalPages } }` |
| POST | `/bookings` | cookie + `Idempotency-Key` | Create (201). Replays return the same body with `Idempotent-Replayed: true` |
| GET | `/bookings/:id` | cookie | One booking, including `createdBy` |
| PATCH | `/bookings/:id` | cookie | Partial update (200). Optional `expectedVersion`: `409 EDIT_CONFLICT` if the booking changed since you loaded it |
| DELETE | `/bookings/:id` | cookie | Delete (204) |
| GET | `/billing/plans` | cookie | Plan catalogue (prices in cents, features) |
| GET | `/billing` | cookie, owner/admin | Plan, subscription status, `canManage`, whether Stripe/webhooks are configured |
| GET | `/billing/invoices` | cookie, owner/admin | Invoice history from our database |
| POST | `/billing/checkout` | owner + `Idempotency-Key` | `{ plan, interval }` → `{ url }` of a hosted Stripe Checkout page (201) |
| POST | `/billing/change-plan` | owner + `Idempotency-Key` | `{ plan: free\|pro\|enterprise, interval? }`: upgrade/downgrade (prorated) or schedule cancellation |
| POST | `/billing/resume` | owner | Undo a scheduled cancellation |
| POST | `/billing/portal` | owner | `{ url }` of Stripe's customer portal (payment method, invoices) |
| POST | `/billing/sync` | owner/admin | Pull subscription + invoices from Stripe now |
| POST | `/webhooks/stripe` | Stripe signature | Webhook endpoint (never uses the session cookie) |
| WS | `/ws/notes/:bookingId` | session cookie | Live notes + presence for one booking (Yjs sync + awareness protocol, see Week 4) |

Example create:

```bash
curl -b cookies.txt -H "Content-Type: application/json" -H "Idempotency-Key: 3f6c1c9e-8a52-4a0e-9a53-0b2f6f0c7a11" \
  -d '{"title":"Crown fitting","clientName":"Daniel Reyes","startsAt":"2027-03-01T10:00:00Z","endsAt":"2027-03-01T11:00:00Z"}' \
  http://localhost:4000/api/bookings
```

Auth endpoints are rate-limited (60 requests / 15 min / IP).

### Postman / Insomnia collection

`docs/postman/slotwise.postman_collection.json`: import it into Postman (**Import** → file) or Insomnia (**Import** → file). It has variables (`baseUrl`, `orgSlug`, `email`, `password`), automatic test scripts, and runs top to bottom: log in → create → **replay with the same key** → key reuse (422) → missing key (400) → validation error (422) → get → patch → delete → get (404). Postman keeps the session cookie automatically.

---

## Booking calendar UI (Week 2)

Signed-in screens live under `/app` with a sidebar (desktop) or top bar + bottom tabs (mobile).

| Route | Screen |
|---|---|
| `/app/calendar` | Month grid (Monday start) with status-coloured chips; tap a day to see its agenda and add a booking for it |
| `/app/bookings` | Searchable, filterable (upcoming / past / all, status), paginated list |
| `?booking=<id>` | **Detail dialog** (deep-linkable): all fields, creator, edit and delete (with confirmation) |
| dialogs | **New / Edit booking** form: title, client, date, start/end time, status, notes |

**Client-side validation** (Zod, on blur and submit): required fields, email format, end time after start time, length limits. Server errors (e.g. `startsAt`) are mapped back onto the matching field.

**Error handling and retry** (`lib/api.js`, `lib/toast.jsx`):

- Network failures and `429/502/503/504` are retried up to 4 times with exponential backoff and jitter (0.4s, 0.8s, 1.6s). The form shows *"Connection problem. Retrying (2 of 4)…"*.
- Retrying is only done when it is **safe**: `GET/PATCH/DELETE`, or a `POST` that carries an `Idempotency-Key`. The form generates one key per submission and reuses it for retries and re-clicks with unchanged data; changed data gets a fresh key.
- Failures show a **toast** with a human message, a `Reference` id for server errors, and a **Retry** button for transient problems. Lists show an inline error state with *Try again*.
- A `401` anywhere sends the user back to sign in (`auth:expired`).

**Responsive:** the calendar switches from event chips to dots on phones, dialogs become bottom sheets, navigation moves to a bottom tab bar, and filters stack. Dialogs use the native `<dialog>` element (focus trap, Esc to close). Times display in the viewer's local timezone.

Known limits (planned): bookings must start and end on the same day in the form, overlap detection between bookings is not enforced, and notes are plain text (edited live since Week 4, see below).

---

## Payments, webhooks and billing UI (Week 3)

### How it fits together

```mermaid
sequenceDiagram
    participant U as Owner (browser)
    participant API as Slotwise API
    participant S as Stripe
    participant DB as PostgreSQL
    U->>API: POST /billing/checkout {plan, interval} (Idempotency-Key)
    API->>S: create customer (once) + Checkout Session
    API-->>U: { url }
    U->>S: pays on the hosted Checkout page (card never touches us)
    S-->>U: redirect to /app/billing?checkout=success
    S->>API: POST /webhooks/stripe (signed event)
    API->>API: verify signature on the RAW body
    API->>DB: BEGIN, claim event id (row lock)
    API->>S: re-fetch the subscription (latest truth)
    API->>DB: store subscription, set tenants.plan, COMMIT
    U->>API: UI polls GET /billing
    API-->>U: plan = Pro  → toast "You're on Pro"
```

The page does not trust the redirect: it shows *"Confirming your payment…"* and polls until the webhook has been processed. If nothing arrives after about 6 seconds (for example no Stripe CLI is running locally), it calls `POST /billing/sync` to pull the state from Stripe directly, so the flow works either way.

### Stripe setup (10 minutes)

Everything uses Stripe **test mode**: no real money, no business verification.

1. Create a free account at https://dashboard.stripe.com/register and stay in **Test mode**.
2. Copy your **Secret key** (`sk_test_…`) from https://dashboard.stripe.com/test/apikeys into `.env` as `STRIPE_SECRET_KEY`.
3. Create the products and prices (monthly and yearly for Pro and Enterprise) in your account. Safe to re-run:
   ```bash
   cd server
   npm run stripe:setup
   ```
   It also prints a `STRIPE_PORTAL_CONFIGURATION_ID=bpc_…` line: add it to `.env`.
4. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli) (Windows: download `stripe_…_windows_x86_64.zip` from https://github.com/stripe/stripe-cli/releases, unzip, and run `stripe.exe`; or `scoop install stripe`). Then:
   ```bash
   stripe login
   stripe listen --forward-to localhost:4000/api/webhooks/stripe
   ```
   It prints `Ready! Your webhook signing secret is whsec_…`. Put that in `.env` as `STRIPE_WEBHOOK_SECRET` and **restart the API**. Leave this terminal running while you test.
5. Sign in as an owner (`owner@brightside.test` / `Password123!`) → **Billing** → **See plans and upgrade** → pay with Stripe's test card.

| Test card | Result |
|---|---|
| `4242 4242 4242 4242` | Succeeds (any future expiry, any CVC, any postcode) |
| `4000 0000 0000 9995` | Declined (insufficient funds) on Checkout |
| `4000 0000 0000 0341` | Attaches fine, but **later charges fail**: use it to see the payment-failed banner |

Without any Stripe keys the app still works; the Billing page just explains what is missing. Without `STRIPE_WEBHOOK_SECRET`, payments started in the app still sync (see above), but changes made inside Stripe's own pages appear only after **Refresh from Stripe**.

> `stripe trigger …` fixtures belong to Stripe's own throw-away customers, not to a Slotwise tenant, so they are acknowledged and ignored (`ignored_unknown_customer`). Test with a real Checkout instead.

### Webhook reliability

Webhook endpoints are public URLs, and Stripe delivers events **at least once**, possibly **twice**, possibly **out of order**. The handler is built for that:

| Concern | How it is handled |
|---|---|
| Forged requests | Signature verified with `stripe.webhooks.constructEvent` on the **raw** body (the route is mounted before `express.json()`); mismatch or tampering → `400 INVALID_SIGNATURE`, nothing runs |
| Duplicate deliveries | Event ids live in `stripe_events`. `stripe_event_begin()` inserts and **locks** the row inside the processing transaction, so a second delivery returns `duplicate` without touching anything |
| Simultaneous duplicates | The second request waits on that row lock and then sees `processed` (tested with 6 parallel deliveries: exactly one is processed) |
| Out-of-order events | Events are only a *trigger*. The handler re-fetches the current subscription/invoice from Stripe, so a stale event cannot overwrite newer state. It also ignores a late event about an old, already ended subscription |
| Processing failure | The whole transaction rolls back, the failure is recorded (`status=failed`, `attempts`, `last_error`), and the endpoint answers **500** so Stripe **redelivers automatically** with exponential backoff. The retry then succeeds (`attempts = 2`) |
| Transient errors (deadlock, dropped DB connection, Stripe 5xx) | Retried in-process with exponential backoff and jitter before giving up (`lib/retry.js`) |
| Unknown customers / unhandled types | Acknowledged with `200` so Stripe doesn't retry forever |
| Tenant isolation | The tenant is found from the Stripe customer id through a `SECURITY DEFINER` function; after that the transaction runs with RLS scoped to that tenant. The Stripe SDK is also pinned to a fixed API version, so response shapes never change underneath us |

Events handled: `customer.subscription.created|updated|deleted|paused|resumed`, `invoice.created|finalized|updated|paid|payment_succeeded|payment_failed|voided|marked_uncollectible`, `checkout.session.completed`.

Outbound Stripe calls use `maxNetworkRetries: 2` and send an **idempotency key** (the client's `Idempotency-Key`, scoped to the tenant) so a double-click can never create two checkout sessions or two customers.

### Plans and rules

| Plan | Monthly | Yearly |
|---|---|---|
| Free | $0 | $0 |
| Pro | $29 | $290 |
| Enterprise | $99 | $990 |

- A tenant's `plan` is **derived from its subscription**, never set by hand. `active`, `trialing` and `past_due` (a grace period while Stripe retries the card) keep the paid plan; anything else (canceled, unpaid, incomplete) means Free.
- **Upgrade** (or any paid ↔ paid change, or monthly ↔ yearly): immediate, with proration.
- **Downgrade to Free**: schedules cancellation at the end of the paid period; the owner keeps the plan until then and can press *Keep my plan* to undo it.
- Only the **owner** can change plans or open the portal; **admins** can view billing and invoices; **members** have no billing access (UI hides it, API returns `403`).
- Plan limits listed on the pricing cards are descriptive in Week 3; enforcing them is a later step.

### Billing UI

| Route | Screen |
|---|---|
| `/app/billing` | Current plan card (status pill, renewal/end date, amount), *Change plan*, *Keep my plan*, *Payment method & invoices* (Stripe portal), **billing history** (table on desktop, cards on phones, with *View* and *PDF* links), manual *Refresh from Stripe* |
| `/app/billing/plans` | Pricing cards with a **Monthly / Yearly** toggle. Buttons adapt: *Upgrade to Pro* (opens Stripe Checkout), *Upgrade*, *Downgrade*, *Switch to yearly billing*, *Current plan*. Changes ask for confirmation and explain proration |

**Webhook-driven changes appear without reloading:**

- after Checkout the page shows *Confirming your payment…*, then a toast and the new plan the moment the webhook (or the sync fallback) lands;
- the billing page refetches every 15 s while visible and when the tab regains focus; if the plan/status changed underneath you (a renewal, a cancellation made in the portal), a toast says so;
- the whole app refreshes the session every 30 s: the sidebar **plan badge** updates, a red **"Your last payment failed"** banner appears for owners and admins when status becomes `past_due`, and an amber banner counts down a scheduled cancellation;
- returning from the Stripe portal triggers a sync automatically.

---

## Real-time collaborative notes (Week 4)

Open any booking and the **Notes** panel becomes a shared document: everyone in the organization who has that booking open edits the same text at the same time, sees who else is there, sees who is typing, and sees whether their work is saved.

### Try it in two browsers

1. Run the API and the client as usual (`npm run dev` in `server` and in `client`).
2. In a normal window sign in as `owner@brightside.test`; in a **private/incognito window** (or another browser) sign in as `frontdesk@brightside.test`. Both use organization `brightside-dental` and password `Password123!`.
3. In both windows open the same booking (Calendar or Bookings → click it) and type in **Notes**.
4. Watch: text appears in the other window as you type; each window shows the other person's avatar; a *"Priya is typing…"* line appears and clears; the status reads *Saving…* then *All changes saved*.
5. Try the network failure cases: in browser DevTools → **Network** → set **Offline** for one window, keep typing, then go back **Online**. Or stop the API with `Ctrl+C` and restart it. Both sides merge and nothing is lost.

### Architecture

```mermaid
flowchart LR
    subgraph Browser A
      TA[textarea] <--> YA[Y.Text CRDT] <--> PA[WebsocketProvider]
    end
    subgraph Browser B
      TB[textarea] <--> YB[Y.Text CRDT] <--> PB[WebsocketProvider]
    end
    PA <-- "ws://host/ws/notes/:bookingId<br/>(session cookie)" --> S
    PB <-- "ws://host/ws/notes/:bookingId" --> S
    subgraph API process
      S[WebSocket server<br/>auth, origin, limits] --> R[Room per booking<br/>Y.Doc + Awareness]
    end
    R -- "debounced save<br/>(RLS-scoped transaction)" --> DB[(PostgreSQL<br/>booking_note_docs + bookings.notes)]
```

- **One room per booking**, held in memory while anybody is connected. The first person to join loads the saved CRDT state from PostgreSQL (or seeds it from the plain-text `bookings.notes`); the last person to leave triggers a final save and the room is freed.
- **Two kinds of messages** share the socket (the standard `y-websocket` protocol): *sync* (document updates, always relayed to everyone) and *awareness* (ephemeral presence: who is here, who is typing; never stored).
- A third custom message, **`saved`**, tells clients which state the database now holds (below).
- The textarea is a plain `<textarea>`: each keystroke becomes a minimal delete/insert on the shared text, and remote edits are written into the box while **your caret is moved so it stays on the same character** (`transformIndex`).

### How conflicts are handled

Two different problems need two different tools:

| What is being edited | Strategy | What a "conflict" looks like |
|---|---|---|
| **Notes** (many people, typing continuously) | **CRDT (Yjs).** Every character is an operation with a unique identity; operations from all users merge in any order and every client ends up with the identical text. | There are none. Two people typing in the same sentence at the same time both keep their words. Locking would make people wait; last-write-wins would silently destroy one person's typing. |
| **Title, time, status, client** (a form, saved all at once) | **Optimistic concurrency.** Each booking has a `version`. The edit form sends `expectedVersion`; the server applies the change only if the version still matches, and bumps it. | `409 EDIT_CONFLICT`: *"Someone else changed this booking while you were editing. Your changes were not saved."* The form closes and the latest version is shown, so nobody's work is overwritten silently. |

Notes changed through the REST API (`PATCH /bookings/:id` with `notes`) are pushed into the live document as an ordinary edit, so connected users see them instantly and nothing diverges.

### Security

| Concern | How it is handled |
|---|---|
| Who may connect | The **session cookie** is verified during the WebSocket upgrade (`401` otherwise); the user must still exist and be active |
| Cross-site WebSocket hijacking | WebSockets are not covered by CORS, so the `Origin` header is checked (`403` unless it is the app origin or one of its subdomains; in development any host on the app's port, so Vite's "Network" URL works) |
| Tenant isolation | The booking is looked up inside the tenant's RLS-scoped transaction. A booking of another organization simply doesn't exist for you: the socket is closed with `4404`. Saving also runs under RLS |
| Fake identities | Clients can announce any name in presence data, so the server **overwrites** it with the identity proven by the session before relaying it (tested: an "Admin Impostor" claim never reaches other users) |
| Abuse | 256 KB maximum message, notes clamped to 2,000 characters **on the server** (the same limit as the REST API; the clamp is itself a CRDT edit so everyone converges), at most 10 sockets per user |
| Dead connections | Ping/pong every 30 s; silent connections are terminated and their presence removed |
| Who may edit notes | Everyone in the organization (that is what "collaborative" means). Other booking fields keep the Week 2 rule: creator, admins and owner only |

### Saving and persistence

- Changes are saved **0.8 s after typing pauses** (never later than 4 s while someone keeps typing), in one transaction: the CRDT state into `booking_note_docs` and a plain-text copy into `bookings.notes`, so lists, search and the REST API keep working without knowing about Yjs.
- After saving, the server broadcasts the **state vector** it stored. Each client compares it with its own latest operation, so the label is exact: **Saving…** until *my* last keystroke is stored, then **All changes saved**.
- Existing plain-text notes are seeded into the CRDT with a fixed client id, which makes seeding **idempotent** (two servers, or a restart, can't double the text). The seed is persisted immediately.
- Deleting a booking closes its room and disconnects editors with close code `4404`, which clients treat as "don't retry".

### Reconnection and offline handling

- The provider **reconnects automatically** with exponential backoff (up to 5 s). On reconnect both sides exchange what they are missing, and the CRDT merges offline edits with everything that happened meanwhile.
- While disconnected the panel shows an amber banner (*"Live connection lost. Reconnecting automatically…"*, with **Retry now**), the status reads *Offline* / *Offline: changes pending*, and you can keep typing. A global strip appears whenever the browser itself is offline.
- Unsynced work is protected: closing the tab shows the browser's warning, and closing or leaving the booking dialog asks for confirmation.
- After three failed attempts the client asks the REST API *why* (a `401` sends you to sign in, a `404` means the booking is gone) and stops retrying on terminal close codes `4400–4499`.

### Limits and honest notes

- **Single API instance.** Rooms live in the memory of one server process. Scaling horizontally needs a shared bus (for example Redis pub/sub, or sticky routing per booking).
- Presence shows **avatars and typing**, not remote cursors; notes are **plain text**, not rich text.
- Offline edits live in memory only (no IndexedDB), hence the unsaved-work guards above.
- A WebSocket authenticated at connect time is not dropped when the session later expires; it ends when it disconnects.
- Behind a reverse proxy in production, forward the `Upgrade` and `Connection` headers for `/ws/` (Vite's dev proxy already does).

---

## Redis caching and the Settings page (Week 5)

### What I built

Every organization now has **settings** (booking defaults, buffers, notice and advance limits, opening hours, time zone, brand colour, confirmation message, an online-booking switch). Owners and admins edit them on a new **Settings** page. Because every screen may need them, they are read far more often than they are written, so they are cached in **Redis**.

- **Backend:** a cache-aside layer over PostgreSQL. Reads go Redis → (miss) PostgreSQL → fill Redis. Writes go PostgreSQL → *then* delete the Redis key.
- **Invalidation + tests:** several layers (below), and `npm run test:cache` proves no stale value is ever served: after saves, under concurrency, during races, and across a Redis outage.
- **Frontend:** a settings page with a live save-state line, a "where did this come from" badge, a live Redis status pill and a cache panel.
- **Degradation:** if Redis is down, the API serves from PostgreSQL and says so; if the API is down, the page shows this browser's last copy and pauses editing. Nothing crashes in either case.

### Try it: cache states and an outage

```bash
docker compose up --build          # now also starts Redis
```

1. Sign in as `owner@brightside.test` (org `brightside-dental`, password `Password123!`) and open **Settings**.
2. Reload the page twice. The badge goes **Loaded from database · now cached** → **Loaded from cache · refreshes in 4m 59s**. (In the browser's Network tab the `X-Cache` header reads `MISS`, then `HIT`.)
3. Change *Buffer between bookings*, watch **Unsaved changes** → **Saving…** → **Saved at 10:42 AM · Cache refreshed**. The cache panel now says *Not cached right now* until the next read.
4. **Break Redis:** `docker compose stop redis`. Within ~10 s the pill turns amber (**Cache offline · using database**) and a notice appears. Reload: the page still loads (badge: *Loaded from database · cache unavailable*) and you can still save.
5. `docker compose start redis`. The pill returns to **Cache online** on its own, with no API restart and no stale data.
6. **Break the API:** stop the server container. A page you have visited before shows **Can't reach the server — showing the last copy saved in this browser**, with editing paused. Start the server and press *Try again now*.
7. **Conflict:** open Settings in two windows, save a change in one, then save a *different field* in the other. You get *Someone else saved first*; their change is loaded **and** your edit is kept on top of it.

Without Docker: install Redis (`brew install redis` / `sudo apt install redis-server`), start it, and set `REDIS_URL=redis://localhost:6379` in `.env`. Leave `REDIS_URL` blank to run with **no cache at all**; the app behaves exactly as in Week 4.

### How the cache works

```mermaid
flowchart LR
    C[Browser] -->|GET /api/settings| A[API]
    A -->|1. GET key| R[(Redis)]
    R -- hit --> A
    R -. miss or down .-> A
    A -->|2. SELECT ... RLS| P[(PostgreSQL)]
    P --> A
    A -->|3. SET key + TTL, best effort| R
    A -->|response + meta + X-Cache| C
```

| Decision | Detail |
|---|---|
| **Pattern** | Cache-aside ([Redis caching patterns](https://redis.io/docs/latest/develop/use/patterns/)). PostgreSQL is always the source of truth; Redis only ever holds a copy. |
| **Key** | `slotwise:v1:tenant:<tenant-uuid>:settings`. The tenant id comes from the **verified session**, never from the request, so one tenant can't read another's entry. `?tenantId=` is ignored (tested). The `v1` lets a future format change roll out without clearing Redis. |
| **Value** | JSON `{ settings, version, updatedAt, cachedAt }`. Anything unparsable or the wrong shape is treated as a miss, deleted and rebuilt. |
| **Defaults** | Live in code (`server/src/settings/schema.js`), not in the database, so a tenant that never saved anything gets complete settings and adding a setting needs no data migration. Stored values that are missing or invalid silently fall back to the default. |

**Invalidation: four layers, each covering a gap in the one before**

1. **Delete after commit.** A save runs in one transaction (`SELECT … FOR UPDATE`, merge, `UPDATE`); only *after* `COMMIT` is the key deleted. Deleting *before* commit would let a concurrent reader re-cache the old row. I **delete rather than overwrite** the key: two concurrent saves could otherwise write to Redis in a different order than they committed and leave an old value cached; a delete is order-independent.
2. **In-process race guard + single-flight.** Each key has a generation counter bumped on every invalidation. A read that began *before* a save and finishes *after* it sees the counter has moved and refuses to write its (now stale) result into Redis. Concurrent cold reads share one database query (no stampede).
3. **Remembered failed deletes.** If `DEL` fails because Redis is unreachable, the key is added to a *pending invalidation* set. While a key is pending the cache is bypassed for it (so the old value can't be served), and the delete is retried when Redis reconnects or on the next read. This is the case that silently breaks most caches: *Redis blips, the delete is lost, Redis returns still holding yesterday's data.*
4. **TTL backstop.** Every entry expires after `SETTINGS_CACHE_TTL_SECONDS` (default 300 s, ±10 % jitter so keys created together don't expire together). Whatever the layers above miss, staleness is bounded.

**Plus:** `version` increments on every save and powers **optimistic locking** (`expectedVersion` → `409 EDIT_CONFLICT`), so two admins can't silently overwrite each other. A "Refresh from database" button (and `POST /api/settings/cache/purge`) clears this tenant's entry on demand.

### Graceful degradation

Redis is an optimisation, never a dependency.

**Backend**

| Situation | What happens |
|---|---|
| `REDIS_URL` unset | Cache `disabled`. Everything reads/writes PostgreSQL. |
| Redis down or unreachable | Reads go to PostgreSQL (`meta.cache: "bypass"`, header `X-Cache: BYPASS`). Saves succeed and report `invalidation-deferred`. `/api/health` stays **200** with `status: "degraded"` (a load balancer must not pull a working API out of rotation for a cache outage). |
| Redis hangs (accepts connections, never answers) | 250 ms command timeout; the request falls back immediately. Tested with a socket that never replies. |
| Redis returns | Reconnects in the background with capped backoff; no restart. Pending deletes are flushed; the cache refills on the next read. |

How: `enableOfflineQueue: false` (commands fail instantly instead of piling up while disconnected), `commandTimeout`, an `error` listener (log at most once per 30 s), and a wrapper whose methods **never throw**.

**Frontend** (`client/src/lib/useSettings.js`), three layers:

1. **Normal:** the API answers; the badge says whether from cache or database.
2. **Cache down:** the API still answers (from PostgreSQL) and says so; the page shows an amber notice and the pill changes. The cache panel's refresh button is disabled. Everything else works, and the status poll clears the notice when Redis returns.
3. **API unreachable:** the page falls back to the last copy it stored in `localStorage` (labelled with its age) and **pauses editing**, because saving against a possibly outdated copy invites conflicts. It reloads by itself when the browser comes back online, or via *Try again now*. With no stored copy you get a normal error state with a retry button.

### Settings API

All routes require a session. Reading is open to any member; changing settings and the cache controls need an **owner or admin**.

| Method & path | Purpose |
|---|---|
| `GET /api/settings` | `{ settings, version, updatedAt, meta }`. `meta.cache` is `hit` / `miss` / `bypass` / `disabled`, mirrored in the `X-Cache` header. |
| `PATCH /api/settings` | Partial update. Body may contain any settings plus optional `expectedVersion`. `422` per-field errors, `409 EDIT_CONFLICT`. Response `meta.cache`: `invalidated` / `invalidation-deferred` / `disabled`. |
| `GET /api/settings/cache-status` | `{ redis: up\|down\|disabled, degraded, entryCached, expiresInSeconds, ttlSeconds, stats }`. Never fails because Redis is down. |
| `POST /api/settings/cache/purge` | Drops **this tenant's** cached entry. |
| `GET /api/health` | `{ status: ok\|degraded, database, cache }`. |

Settings: `timezone`, `defaultDurationMinutes` (5–480), `bufferMinutes` (0–120), `minNoticeHours` (0–720), `maxAdvanceDays` (1–365), `businessHoursStart` / `businessHoursEnd` (`HH:MM`, end after start), `allowOnlineBooking`, `brandColor` (`#RRGGBB`), `confirmationMessage` (≤ 500 chars). Unknown fields are rejected, like every other endpoint. Data lives in the existing `tenants.settings` JSONB column and `tenants.timezone`; migration `006_tenant_settings.sql` only adds `settings_version`. Tenant isolation is still enforced by RLS on the database side. Responses carry `Cache-Control: no-store`. Postman requests are in the collection's *Settings & cache* folder.

### Settings page UI

Route `/app/settings` (owners and admins; members are redirected and the API enforces it too).

| Indicator | Where | Meaning |
|---|---|---|
| **Save state** | Sticky bar at the bottom | *All changes saved* · *Unsaved changes* · *Fix the highlighted fields to save* · *Saving…* · *Saved at 10:42 AM · Cache refreshed* · error / conflict messages. It is an `aria-live` region. |
| **Source badge** | Page header | *Loaded from cache · refreshes in 4m 05s* · *Loaded from database · now cached* · *Loaded from database · cache unavailable* · *Offline copy from this browser · saved 10:31 AM* |
| **Cache pill** | Page header | Live (polled every 10 s while the tab is visible): *Cache online* / *Cache offline · using database* / *Cache not configured* |
| **Cache panel** | Bottom of the page | Whether your entry is cached and when it expires, settings version, hit/miss/fallback counters, *Refresh from database* |

Also: per-field validation that mirrors the server (errors appear after a field is touched or a save is attempted), server errors shown on the right field, only changed fields are sent, a *Discard* button, and a warning before closing the tab with unsaved edits.

### Limits and honest notes

- **The settings are stored, cached and editable, but the booking rules do not read them yet.** Week 5 is about the caching layer and admin UI; wiring `bufferMinutes`, `minNoticeHours` and the rest into booking validation is a natural next step (the cached read makes that cheap).
- **Invalidation is per API process for races.** The generation counter and single-flight map are in memory. With several API instances, a read on instance A that races a save on instance B could re-cache an old value; the TTL (default 5 min) bounds that. Making it airtight across instances would need a tombstone or version check in Redis (Lua), which I judged more machinery than this feature warrants.
- **Pending deletes are lost on a process restart.** If Redis *and* the API both go down right after a save that couldn't invalidate, the old entry can survive until its TTL.
- **Redis stats are process-wide counters**, not per tenant.
- **Docker.** The cache tests were run against real Redis 7 and PostgreSQL 16 processes directly; `docker-compose.yml` was updated carefully, but I had no Docker daemon available to run `docker compose up` itself. Please run it once on your machine.

---

## Testing

```bash
# from server/  (API running + database seeded)
npm run test:isolation   # 9 RLS checks, incl. idempotency_keys, subscriptions, invoices and the locked-down stripe_events
npm run test:api         # 13 end-to-end checks: idempotency (replay, reuse, 8 concurrent), validation, RBAC, cross-tenant 404s
npm run test:billing     # 27 checks: real webhook signatures, duplicates, 6 parallel deliveries, out-of-order, failure + redelivery, checkout, change-plan, portal, sync
npm run test:realtime    # 15 checks over REAL WebSockets with real Yjs clients: auth/origin/tenant rules, two users syncing, simultaneous edits, spoof-proof presence, typing, saved confirmation, offline merge, auto-reconnect, size cap, REST<->live sync, optimistic locking, delete handling
npm run test:cache       # 24 checks against REAL Redis + PostgreSQL: hit/miss, invalidation, read-your-writes, TTL expiry, stampede, in-flight race, tenant isolation, optimistic locking, and outages (Redis refused, hung, DEL failing, then recovering)
npm test                 # all five (needs REDIS_URL set)

# from client/  (API running + database seeded)
npm test                 # 41 tests in 7 files (+11 for the Settings page: save states, 422s, conflicts, Redis down/up, API unreachable + browser copy, role gate): caret/diff/CRDT unit tests, a two-user simulation of the notes UI (sync, presence, typing, save status, offline + reconnect), version-conflict form, provider wiring, billing UI, and real-API flows
```

The real-time tests start the actual API + WebSocket server on a random port and connect real Yjs clients (several users and tabs), so broadcasting and state synchronisation are verified end to end. The notes UI tests replace the network with an in-memory hub that behaves like the server, which lets them script offline periods precisely.

The billing tests run the API in-process with a **fake Stripe client** (no network, no keys needed) but use Stripe's **real** webhook signing and verification code. Calls to the real Stripe API happen only when you use the app with your test keys.

The cache tests simulate outages with *real* failures (a closed port, a TCP server that never answers, a `DEL` that throws), and I checked they have teeth by deliberately removing the race guard, the pending-invalidation memory and the invalidation itself: each removal made the matching checks fail.

In Docker: `docker compose exec server npm test` (Redis is reachable there as `redis://redis:6379`).

---

## Environment variables

Validated at startup with Zod (`server/src/config/env.js`); the API refuses to boot with a clear message if anything is missing or malformed.

| Variable | Purpose |
|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | The PostgreSQL container |
| `APP_DB_PASSWORD` | Password for the restricted runtime role `app_user` (min 8 chars) |
| `DATABASE_ADMIN_URL` | Owner connection: migrations, seed, isolation test only |
| `DATABASE_URL` | Runtime connection as `app_user` (RLS applies) |
| `JWT_SECRET` | Signing secret, **min 32 chars** |
| `JWT_EXPIRES_IN` | Session lifetime (default `7d`) |
| `REDIS_URL` | *(optional)* `redis://host:6379`. Blank = no cache (the app works exactly as before). Docker Compose sets it to `redis://redis:6379` |
| `REDIS_PORT` | Host port for the Redis container (default `6379`) |
| `SETTINGS_CACHE_TTL_SECONDS` | Safety-net expiry for cached settings (default `300`, range 5–86400) |
| `CLIENT_ORIGIN` | Allowed CORS origin and reset-link base |
| `PORT`, `NODE_ENV` | API port and mode |
| `STRIPE_SECRET_KEY` | *(optional)* `sk_test_…`; enables Checkout, plan changes, portal, sync |
| `STRIPE_WEBHOOK_SECRET` | *(optional)* `whsec_…`; enables the webhook endpoint |
| `STRIPE_PORTAL_CONFIGURATION_ID` | *(optional)* `bpc_…`; printed by `npm run stripe:setup` |

Docker Compose overrides the two connection URLs so the host is `db`.

---

## Seed data

Every seeded account uses the password **`Password123!`**.

| Organization (`slug`) | Plan | Timezone | Accounts |
|---|---|---|---|
| Brightside Dental (`brightside-dental`) | free | America/New_York | `owner@brightside.test`, `admin@brightside.test`, `frontdesk@brightside.test` |
| Northwind Physio (`northwind-physio`) | free | Europe/London | `owner@northwind.test`, `admin@northwind.test`, `therapist@northwind.test` |
| Atlas Coworking (`atlas-coworking`) | free | Asia/Karachi | `owner@atlas.test`, `admin@atlas.test`, `community@atlas.test` |

All three start on the **Free** plan (a plan only changes through Stripe). Each organization has 5 bookings (confirmed / pending / cancelled) dated relative to today. The seed is idempotent; `npm run seed:reset` wipes and re-seeds.

---

## Project structure

```
slotwise/
├── docker-compose.yml          # db + redis + server + client
├── .env.example
├── server/
│   ├── Dockerfile
│   ├── scripts/                # verify-isolation.js, verify-bookings-api.js, verify-billing.js, verify-realtime.js, verify-cache.js, stripe-setup.js
│   └── src/
│       ├── config/env.js       # Zod env validation
│       ├── db/
│       │   ├── migrations/     # 001_init, 002_rls, 003_idempotency_and_booking_rules, 004_billing, 005_collab_notes, 006_tenant_settings
│       │   ├── pool.js         # runtime pool + withTenant() + resolveTenant()
│       │   ├── admin.js        # owner pool (migrate/seed only)
│       │   ├── migrate.js      # tiny migration runner (+ creates app_user)
│       │   └── seed.js
│       ├── cache/              # redis.js (never-throws Redis wrapper: timeouts, reconnect, pending invalidations, stats)
│       ├── settings/           # schema.js (defaults + validation), service.js (cache-aside read, transactional write, invalidation)
│       ├── realtime/           # server.js (upgrade auth, sockets, heartbeat), rooms.js (Yjs rooms, persistence, awareness)
│       ├── billing/            # plans.js, stripeClient.js, sync.js (subscription/invoice upserts), webhooks.js (event processor)
│       ├── lib/                # schemas, bookingSchemas, idempotency, retry, HttpError, asyncRouter
│       ├── middleware/         # auth, validate, errorHandler
│       ├── routes/             # auth.js, tenants.js, bookings.js, billing.js, settings.js, webhooks.js
│       ├── app.js
│       └── index.js
└── client/
    ├── Dockerfile
    ├── tests/                  # unit + jsdom UI tests (notes, billing, conflict, provider, ytext binding)
    └── src/
        ├── components/         # AppLayout, Modal, BookingFormModal, BookingDetailModal, BillingBits, CacheIndicators, CollaborativeNotes, PresenceAvatars, ConnectionBanner, States, Field, ...
        ├── lib/                # api (retry), toast, dates, money, useApi, useBilling, useSettings, useCollabNotes, ytextBinding, useOnline, validation, useForm, AuthContext, BookingsContext
        └── pages/              # Calendar, BookingsList, Billing, Plans, Settings, Onboarding, Login, Register, ForgotPassword, ResetPassword
```
`docs/postman/` holds the API collection.

---

## Design decisions

- **RLS over "remember to add WHERE tenant_id".** Application-level filters fail silently the day someone forgets one. RLS moves the guarantee into the database.
- **Two database roles.** Superusers and table owners bypass RLS, so the API runs as a limited `app_user`; only migrations use the owner.
- **Transaction-local tenant setting** (`set_config(…, true)`) is safe with connection pooling.
- **`SECURITY DEFINER` resolver** instead of a permissive policy: login needs to find a tenant before it has a tenant context, and this exposes the minimum possible surface.
- **Composite foreign keys** protect integrity across tenants, beyond what RLS alone provides.
- **httpOnly cookie sessions** rather than `localStorage` tokens, to keep tokens out of reach of XSS.
- **Plain SQL migrations** with a ~40-line runner: transparent for learning; an ORM migration tool can replace it later without changing the schema.
- **Idempotency in the database transaction** (not an in-memory cache): the key and the booking commit together, so a crash can never leave one without the other, and it works across multiple API instances.
- **One standard error envelope** with a machine-readable `code`, so the frontend branches on `code`/`status` instead of parsing messages.
- **Retry only what is safe**: blind retries of non-idempotent writes are how duplicate bookings happen; the client never retries a `POST` without an `Idempotency-Key`.
- **`404` instead of `403` across tenants**, so IDs of other organizations can't be probed.
- **Webhook events are triggers, not truth.** Each handler re-fetches the object from Stripe, which removes ordering bugs and any dependence on the payload's shape across API versions. The cost is one extra API call per event.
- **Idempotency by event id inside the processing transaction**: the claim, the data changes and the "done" mark commit together, so a crash can never leave an event half-applied.
- **Stripe SDK pinned to an exact version** (17.7.0, API `2025-02-24.acacia`): upgrades are deliberate, never silent.
- **Hosted Stripe Checkout and Customer Portal** instead of custom card forms: card data never touches our servers (smallest PCI scope) and SCA/3-D Secure is handled by Stripe.
- **Plan is derived from the subscription**, one source of truth; the UI trusts our database and stays fast, while `sync` can always repair drift.
- **Prices found by `lookup_key`**, so there are no price ids to copy between environments.
- **A CRDT (Yjs) for notes, optimistic locking for the form.** Shared free text needs merging without conflicts; a structured form is better served by "reject if someone saved first". Using each where it fits avoids both lost edits and edit-locks.
- **The server stamps identities.** Anything a client says about *who it is* is untrusted, so presence data is overwritten with what the session proves.
- **Saving is confirmed with state vectors, not timers.** The "All changes saved" label is true: it appears only after the server reports it stored the client's last operation.
- **Plain text mirrored next to the CRDT.** `bookings.notes` stays a normal column, so search, lists, exports and the REST API need no CRDT knowledge, and the CRDT can be rebuilt from it.
- **Reuse the battle-tested protocol** (`y-websocket` message format) with a hand-written, small, authenticated server, instead of the library's unauthenticated demo server.
- **Cache-aside, with PostgreSQL as the only source of truth.** Redis can be lost at any moment without losing data, which is what makes graceful degradation possible.
- **Invalidate by deleting, after commit.** Overwriting the cache on write can leave an old value behind when two saves interleave; deleting can't, and it costs one extra read.
- **A cache that can't be trusted to stay reachable must remember failed deletes.** Otherwise an outage can resurrect stale data when Redis returns.
- **Fail fast, not slow.** No offline queue and a short command timeout: during an outage requests fall back instantly instead of waiting on a dead connection.
- **Health says "degraded", not "down"** when only the cache is gone, so infrastructure keeps routing traffic to a working API.
- **Defaults in code, not in the database**, so new settings need no data migration and bad stored values can't break the page.
- **Pause editing on an offline copy.** Showing the last known settings is helpful; letting someone save against them is how overwrites happen.
- **On a conflict, rebase instead of discard.** The form keeps what the user typed and adopts everything else from the newer version, so saving again can't revert the other admin's change.
- **Zod on both sides** gives instant UX feedback while the server stays the source of truth.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Invalid environment variables` on boot | Copy `.env.example` to `.env` and fill the listed variables |
| `port 5432 is already allocated` | A local PostgreSQL is running. Stop it or set `POSTGRES_PORT=5433` in `.env` |
| `password authentication failed for user "postgres"` (no Docker) | Make `DATABASE_ADMIN_URL` use the password you set during installation |
| Changed `.env` but DB still uses old password | The volume keeps the first password: `docker compose down -v` then `up --build` |
| Hot reload not working on Windows | Already handled with polling; restart with `docker compose restart client` |
| `/api` calls fail in the browser | Confirm `http://localhost:4000/api/health` responds |
| `relation "idempotency_keys" does not exist` | Run the new migration: `npm run migrate` (Docker does this on start) |
| Billing page says "Stripe isn't configured" | Add `STRIPE_SECRET_KEY` to `.env` and restart the API |
| `The Pro monthly price doesn't exist in Stripe yet` | Run `npm run stripe:setup` once |
| Paid, but the plan stays Free | Make sure `stripe listen` is running and `STRIPE_WEBHOOK_SECRET` is set (restart the API). Or press **Refresh from Stripe** |
| Webhook returns `400 INVALID_SIGNATURE` | The `whsec_` in `.env` doesn't match the running `stripe listen`. Copy the one it printed, then restart |
| Notes say *Connecting…* forever | The API isn't running, or the `/ws` proxy isn't active: restart `npm run dev` in `client`. Check the API log for `[notes]` lines |
| WebSocket `403` in the browser console | The page's origin doesn't match `CLIENT_ORIGIN` in `.env` (production), or you opened it on a different port |
| WebSocket `401` | Your session expired; sign in again |
| Notes box is empty after switching bookings | Each booking has its own document; the box fills as soon as it says *All changes saved* |
| Settings page says *Cache offline* | Redis isn't running or `REDIS_URL` is wrong. `docker compose up redis` (or start Redis locally). The app keeps working meanwhile |
| Settings page says *Cache not configured* | `REDIS_URL` is blank; set it and restart the API |
| `npm run test:cache` says `REDIS_URL is not set` | Set `REDIS_URL=redis://localhost:6379` in `.env` and make sure Redis is running |
| `column "settings_version" does not exist` | Run the new migration: `npm run migrate` (Docker does this on start) |
| Calendar looks empty | Seed bookings are dated relative to the day you seeded. Run `npm run seed:reset`, or create some |

---

## Roadmap

- [x] **Week 1:** Architecture, multi-tenant schema, RLS, auth UI
- [x] **Week 2:** Idempotent booking APIs, error schema, Postman collection, calendar/list UI, toasts and retry
- [x] **Week 3:** Stripe subscriptions, pricing page, checkout, billing history, signed and idempotent webhooks with retries
- [x] **Week 4:** Real-time collaborative notes (WebSockets + Yjs CRDT), presence and typing indicators, auto-save status, optimistic concurrency, reconnection and offline handling, multi-user tests
- [x] **Week 5:** Redis (Docker) caching of tenant settings with layered invalidation and coherency tests, tenant admin Settings page with save-state and cache-status indicators, graceful degradation to PostgreSQL on both backend and frontend
- [ ] **Remaining from the overall project brief:** make booking rules consume the cached settings, a documented zero-downtime migration procedure, and cloud deployment
