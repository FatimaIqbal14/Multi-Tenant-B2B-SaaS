# Slotwise — Multi-Tenant SaaS Booking Platform

A multi-tenant booking platform where every organization gets its own private calendar, enforced **by the database itself** with PostgreSQL Row-Level Security.

> **Status: Week 6 of the internship track: Zero-Downtime Migrations, UI Polish, Docker and Production Readiness ✅** (Weeks 1 to 5 ✅)

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS 3, React Router, Zod |
| Backend | Node.js 20, Express 4, Zod, JWT (httpOnly cookie), bcrypt |
| Database | PostgreSQL 16 with Row-Level Security |
| Payments | Stripe (Checkout, Billing, Customer Portal, Webhooks) |
| Real-time | WebSockets (`ws`) + Yjs CRDT + awareness (presence) |
| Caching | Redis 7 (`ioredis`): tenant settings cache with invalidation and graceful degradation |
| Infrastructure | Docker Compose, nginx, GitHub Actions |
| Testing | Node test scripts, Vitest, Playwright, ESLint |

---

## Table of contents
1. [Week 1 deliverables](#week-1-deliverables)
   - [Week 2 deliverables](#week-2-deliverables)
   - [Week 3 deliverables](#week-3-deliverables)
   - [Week 4 deliverables](#week-4-deliverables)
   - [Week 5 deliverables](#week-5-deliverables)
   - [Week 6 deliverables](#week-6-deliverables)
2. [Quick start (Docker, one command)](#quick-start-docker-one-command) · [system architecture](#system-architecture) · [health checks](#health-checks-logging-and-rate-limits) · [migrations](#zero-downtime-migrations) · [production build](#frontend-production-build) · [deployment](#deployment)
3. [Running without Docker (installing PostgreSQL)](#running-without-docker)
4. [Architecture & tenant isolation](#architecture--tenant-isolation)
5. [ERD](#erd)
6. [Verifying isolation](#verifying-isolation)
7. [Authentication UI](#authentication-ui)
8. [Booking APIs (Week 2)](#booking-apis-week-2): [idempotency](#idempotency-how-retries-never-double-book) · [error schema](#error-response-schema) · [reference](#api-reference) · [Postman](#postman--insomnia-collection)
9. [Booking calendar UI (Week 2)](#booking-calendar-ui-week-2)
10. [Payments, webhooks and billing UI (Week 3)](#payments-webhooks-and-billing-ui-week-3): [Stripe setup](#stripe-setup-10-minutes) · [webhooks](#webhook-reliability) · [UI](#billing-ui)
11. [Real-time collaborative notes (Week 4)](#real-time-collaborative-notes-week-4): [try it](#try-it-in-two-browsers) · [conflicts](#how-conflicts-are-handled) · [security](#security) · [saving](#saving-and-persistence) · [offline](#reconnection-and-offline-handling)
12. [Redis caching and the settings page (Week 5)](#redis-caching-and-the-settings-page-week-5): [run Redis](#running-redis) · [try it](#try-it-kill-redis-while-the-app-is-running) · [patterns](#the-caching-patterns-used) · [coherency](#coherency-guarantees) · [degradation](#graceful-degradation) · [UI](#settings-ui)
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

### Week 4 deliverables

| Requirement | Status | Where |
|---|---|---|
| Real-time multiplayer presence for booking notes (WebSockets) | ✅ | `server/src/realtime/` (`ws` server), `client/src/lib/useCollabNotes.js` |
| Collaborative notes UI: live typing indicators, presence avatars, auto-save status | ✅ | `client/src/components/CollaborativeNotes.jsx`, `PresenceAvatars.jsx` |
| Conflict handling (CRDT, the advanced option) | ✅ | Yjs for notes; optimistic locking (`version` / `expectedVersion`, `409 EDIT_CONFLICT`) for the other fields |
| Automatic reconnection and offline banners | ✅ | provider auto-reconnect with backoff, `ConnectionBanner.jsx`, in-panel banner, unsaved-work guards |
| Automated tests for multi-user broadcasting and state sync | ✅ | `server/scripts/verify-realtime.js` (15 checks over real WebSockets), `client/tests/notes.test.jsx`, `ytextBinding.test.js`, `provider.test.js`, `conflict.test.jsx` |

### Week 5 deliverables

| Requirement | Status | Where |
|---|---|---|
| Redis via Docker, caching tenant-specific settings | ✅ | `docker-compose.yml` (`redis` service), `server/src/cache/` |
| Cache invalidation strategies | ✅ | write-through refresh, explicit invalidation, TTL + jitter, queued invalidation after an outage, version guard |
| Tests asserting cache coherency | ✅ | `server/scripts/verify-cache.js` (18 checks against real Redis, including a real kill-and-restart of the server) |
| Tenant admin settings page | ✅ | `client/src/pages/SettingsPage.jsx` |
| Visual indicators for save states and cache status | ✅ | `SaveIndicator.jsx`, `CachePanel.jsx` |
| Graceful degradation (fall back to the database) on backend **and** frontend | ✅ | `cache/redis.js` (fail-fast + circuit breaker), `SettingsContext.jsx` (local fallback copy), banners |

The cached settings are **used**, not just displayed: every booking create or reschedule reads them to enforce the organization's rules (notice period, how far ahead people may book), and the new-booking form takes its default length and opening time from them.

Also new in Week 4: server-stamped presence identities (spoof-proof), origin and session checks on the WebSocket, a `saved` confirmation protocol that drives the *Saving… / All changes saved* label, and cleanup when a booking is deleted.

Also new in Week 3: `npm run stripe:setup` (creates products and prices in your own Stripe test account), a self-healing **sync** fallback for when webhooks can't reach a laptop, and 27 billing tests plus 4 billing UI tests.

Beyond the brief (Week 1): a runnable **isolation test suite** (`npm run test:isolation`) that attacks the database as a tenant and proves it holds.

### Week 6 deliverables

| Requirement | Status | Where |
|---|---|---|
| Zero-downtime migration, tested on 100,000 rows | ✅ | `server/src/db/migrations/007_*.js` and `008_*.js`, `npm run test:migration`, [docs/MIGRATIONS.md](docs/MIGRATIONS.md) |
| UI polish: responsive audit, 404 / 500 pages, empty states | ✅ | `client/src/pages/NotFoundPage.jsx`, `ServerErrorPage.jsx`, `components/ErrorBoundary.jsx`, `e2e/tests/responsive.spec.js` |
| Full-stack Docker Compose (web, API, DB, Redis) | ✅ written, [see the caveat](#what-has-and-has-not-been-verified) | `docker-compose.yml`, `docker-compose.dev.yml`, both Dockerfiles |
| Health check endpoints | ✅ | `/api/health`, `/api/ready` |
| README with architecture diagrams and setup | ✅ | this file, [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Frontend production build optimization | ✅ | route-level code splitting, vendor chunks, gzip and cache headers |

Also done from [mentor feedback](docs/FEEDBACK_AND_ROADMAP.md): the REST vs live-notes edge case, live notes shared across several API instances (Redis Pub/Sub), structured logging, Redis-backed rate limiting, CI with GitHub Actions, browser tests and linting.

The course exit survey is completed on the internship portal, not in this repository.

---

## Quick start (Docker, one command)

**Prerequisite:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows/macOS) or Docker Engine + Compose plugin (Linux). No Docker? Use [Running without Docker](#running-without-docker).

```bash
git clone https://github.com/FatimaIqbal14/Multi-Tenant-B2B-SaaS.git slotwise
cd slotwise
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
docker compose up --build
```

Edit `JWT_SECRET` and the passwords in `.env` first for anything beyond your own computer. Compose starts PostgreSQL and Redis, runs a one-off `migrate` job (migrations plus demo data), then the API, then the web server.

| What | Address |
|---|---|
| Web app (nginx, production build) | http://localhost:8080 |
| Liveness / readiness | http://localhost:8080/api/health · http://localhost:8080/api/ready |

Sign in with org `brightside-dental`, email `owner@brightside.test`, password `Password123!` (see [Seed data](#seed-data)).

```bash
docker compose exec server npm run test:isolation   # prove tenant isolation
docker compose exec server npm run seed:reset       # wipe and re-seed
docker compose up -d --scale server=2               # two API instances sharing notes through Redis
docker compose logs -f server                       # JSON logs
docker compose down                                 # stop (add -v to DELETE the database)
```

**Hot reload while coding** (web on http://localhost:5173, API on 4000):

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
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

Already set up from an earlier week? Keep your `.env`, run `npm install` in `server` and `client`, then `npm run migrate` in `server`.

```bash
cp .env.example .env     # Windows PowerShell: Copy-Item .env.example .env   # make DATABASE_ADMIN_URL's password match the one you chose for postgres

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

## System architecture

```mermaid
flowchart LR
    B[Browser] -->|HTTPS| W["web: nginx<br/>static React build"]
    W -->|"/api, /health, /ready"| A["server: Express API<br/>1..N instances"]
    W -->|"/ws (WebSocket)"| A
    A -->|"app_user + RLS"| P[(PostgreSQL 16)]
    A <-->|"cache, rate limits,<br/>notes Pub/Sub"| R[(Redis 7)]
    S[Stripe] -->|signed webhooks| W
    M["migrate (one-off job)"] -->|owner role| P
```

Live notes with more than one API instance:

```mermaid
sequenceDiagram
    participant A as User A
    participant I1 as API 1
    participant R as Redis
    participant I2 as API 2
    participant B as User B
    participant DB as PostgreSQL
    A->>I1: Yjs update
    I1->>R: publish on the booking's channel
    R->>I2: deliver
    I2->>B: Yjs update
    I1->>DB: lock booking, merge with stored state, save
```

PostgreSQL is the only required dependency. If Redis is down the app keeps working; the difference is that people connected to **different** API instances do not see each other's typing until it returns, and rate limits are counted per instance.

---

## Health checks, logging and rate limits

| Endpoint | Question it answers | Fails when |
|---|---|---|
| `GET /health` (also `/api/health`) | Is the process alive? | only if the process is dead. It reports Redis but never depends on anything |
| `GET /ready` (also `/api/ready`) | Should it get traffic? | PostgreSQL unreachable, required migration missing, or shutting down (`503`) |

- **Logs** are JSON lines (Pino) with `requestId`, `tenantId`, `userId`, status and duration. Query strings, bodies and cookies are not logged.
- **Rate limits** are shared through Redis and fall back to per-process memory: authentication 60 requests per 15 minutes per IP, booking creation 60 per minute per user (1000 for both outside production).
- **Shutdown:** on `SIGTERM` the API reports not ready, saves open notes and exits.

---

## Zero-downtime migrations

Expand, backfill, validate, then contract. The Week 6 change adds `bookings.status_changed_at` (shown in the app as "since …") and replaces an index, while the previous app version keeps running.

```bash
cd server
npm run migrate -- --to=007   # expand, backfill, constrain
npm run migrate               # contract, after the new version is deployed
npm run test:migration        # 100,000 rows in a throwaway database, under load
npm run seed:large            # optional: 100,000 bookings in YOUR dev database
```

One run on a 2-CPU Linux sandbox:

| Run | Slowest read / write | Errors |
|---|---|---|
| Online expand | 14 ms / 20 ms | 0 |
| Online contract | 7 ms / 7 ms | 0 |
| Naive single transaction (for contrast) | 1814 ms / 1816 ms | 24 |

Procedure, lock safety and rollback: [docs/MIGRATIONS.md](docs/MIGRATIONS.md).

---

## Frontend production build

Pages load on demand (`React.lazy`), React and the form libraries are separate long-cached chunks, the booking dialog (with the live-notes code) loads only when opened, and nginx compresses responses, caches hashed files for a year and never caches `index.html`.

| | Before (Week 5) | After (Week 6) |
|---|---|---|
| JavaScript files | 1 | split per route |
| JavaScript needed for first load (gzip) | 119.8 KB | about 75 to 80 KB |

Measured with `npm run build`. If `NODE_ENV=test` is set in your shell, Vite bundles React's development build and the numbers are much larger.

---

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the production variables, release order and rollback. **No cloud deployment has been done yet.**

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
        jsonb settings "booking rules (Week 5), cached in Redis"
        integer settings_version "bumped on every settings save; the cache never goes backwards"
        text settings_updated_by_name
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

Expected: `All 9 isolation checks passed ✅`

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
    S->>DB: BEGIN, INSERT key K ... ON CONFLICT DO NOTHING
    S->>DB: INSERT booking, UPDATE key K with response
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
| 409 | `CONFLICT`, `EDIT_CONFLICT`, `ALREADY_SUBSCRIBED`, `NO_SUBSCRIPTION`, `NO_CUSTOMER` | Conflict with current state (`EDIT_CONFLICT`: someone saved this booking or these settings first) |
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
| GET | `/health` | – | Process liveness, plus Redis status |
| GET | `/ready` | – | `503` unless PostgreSQL is reachable and migrated |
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
| GET | `/settings` | cookie (any member) | Effective settings + `cache: { source, hit, ttlSeconds }`. Header `X-Cache`: `HIT` / `MISS` / `BYPASS` (Redis down) / `DISABLED` |
| PATCH | `/settings` | owner/admin | Partial update with optional `expectedVersion`. Returns the new settings + `cache: { refreshed, invalidationQueued, redis }` |
| GET | `/settings/cache` | owner/admin | Cache inspector: Redis status, this tenant's entry (version, TTL), counters. Answers even when Redis is down |
| DELETE | `/settings/cache` | owner/admin | Remove this tenant's cache entry (`purged: false` + `redis: "down"` if unreachable; never an error) |

Example create:

```bash
curl -b cookies.txt -H "Content-Type: application/json" -H "Idempotency-Key: 3f6c1c9e-8a52-4a0e-9a53-0b2f6f0c7a11" \
  -d '{"title":"Crown fitting","clientName":"Daniel Reyes","startsAt":"2027-03-01T10:00:00Z","endsAt":"2027-03-01T11:00:00Z"}' \
  http://localhost:4000/api/bookings
```

Auth endpoints and booking creation are [rate-limited](#health-checks-logging-and-rate-limits).

### Postman / Insomnia collection

`docs/postman/slotwise.postman_collection.json`: import it into Postman (**Import** → file) or Insomnia (**Import** → file). It has variables (`baseUrl`, `orgSlug`, `email`, `password`), automatic test scripts, and runs top to bottom: log in → create → **replay with the same key** → key reuse (422) → missing key (400) → validation error (422) → get → patch → delete → get (404). Postman keeps the session cookie automatically.

---

## Booking calendar UI (Week 2)

Signed-in screens live under `/app` with a sidebar (desktop) or top bar + bottom tabs (mobile).

| Route | Screen |
|---|---|
| `/app/calendar` | Month grid (Monday start) with status-coloured chips; tap a day to see its agenda and add a booking for it |
| `/app/bookings` | Searchable, filterable (upcoming / past / all, status), paginated list |
| `/500`, unknown paths | Server-error page and 404 page |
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

- **Several API instances** share rooms through Redis Pub/Sub (Week 6). Without Redis each instance is on its own. The 10-connections-per-user cap is counted per instance.
- Presence shows **avatars and typing**, not remote cursors; notes are **plain text**, not rich text.
- Offline edits live in memory only (no IndexedDB), hence the unsaved-work guards above.
- A WebSocket authenticated at connect time is not dropped when the session later expires; it ends when it disconnects.
- A reverse proxy must forward the `Upgrade` and `Connection` headers for `/ws/` (the bundled nginx and Vite's dev proxy already do).

---

## Redis caching and the settings page (Week 5)

Each organization has **settings** (name, time zone and booking rules such as minimum notice and how far ahead people can book). They are read constantly (every booking create or reschedule, every page load for the form defaults) and change rarely, which is exactly what a cache is for. Redis holds a copy so most reads never touch PostgreSQL; PostgreSQL stays the source of truth, and **if Redis disappears the app keeps working**, a little slower.

### Running Redis

| Situation | What to do |
|---|---|
| **Docker works** | `docker compose up -d redis` (the full `docker compose up --build` starts it too). The service is a bounded cache: 64 MB, least-recently-used eviction, no persistence |
| Docker, just Redis | `docker run -d --name slotwise-redis -p 6379:6379 redis:7-alpine` |
| **Windows without Docker** | Install [Memurai Developer](https://www.memurai.com/get-memurai) (a Redis-compatible Windows service), or Redis inside WSL: `sudo apt install redis-server && redis-server`. Both listen on `localhost:6379` |
| macOS / Linux | `brew install redis && brew services start redis` / `sudo apt install redis-server` |
| **No Redis at all** | Leave `REDIS_URL=` empty in `.env`. Everything works; the Settings page shows *"Caching not enabled"* |

Then set `REDIS_URL=redis://localhost:6379` in `.env` (Docker Compose sets it for you) and restart the API. Check: open http://localhost:4000/api/health, you should see `"redis":"up"`. Production: use `rediss://user:password@host:6380` (TLS and credentials live in the URL).

### Try it: kill Redis while the app is running

1. Sign in as `owner@brightside.test` (`brightside-dental`, `Password123!`) and open **Settings**. The **Cache** panel says *Redis connected*; the first read shows *Read from database, now cached* and the next ones *Served from cache*, with a countdown to expiry.
2. Change "Default booking length", **Save changes**: the indicator goes *Unsaved changes → Saving… → Saved*, and the panel confirms *the cache was refreshed straight away*. Open **New booking** (the form now starts at your opening time and lasts your default length).
3. Click **Reload from database**: the entry is cleared and the next read is a fresh database read that refills it.
4. **Stop Redis** (`docker stop slotwise-redis`, or stop Memurai). Within seconds an amber banner says *The cache is offline*, the panel shows *Redis unreachable*, and the page **keeps working**: you can still edit and save; the save reports *"Database updated. The cache is offline and will catch up when it returns."*
5. **Start Redis again**: the panel recovers on its own; the old cached copy (now out of date) is removed before it can be served; the next read refills the cache.
6. Open Settings in two browsers and save in one: the other follows along within seconds (or warns you, if you have unsaved edits, instead of overwriting them).

### Architecture

```mermaid
flowchart TD
    R[GET /api/settings] --> A{Redis reachable?}
    A -- yes --> B{Entry in Redis?}
    B -- hit --> H[Return cached copy<br/>X-Cache: HIT]
    B -- miss --> S[One shared database load<br/>single-flight, re-checks Redis first]
    S --> P[(PostgreSQL<br/>source of truth)]
    P --> F[Fill Redis: version-guarded, TTL ± 10%]
    F --> M[Return<br/>X-Cache: MISS]
    A -- no, or breaker open --> D[Read PostgreSQL directly<br/>X-Cache: BYPASS]
    D --> P
```

```mermaid
sequenceDiagram
    participant UI as Settings page
    participant API
    participant DB as PostgreSQL
    participant RD as Redis
    UI->>API: PATCH /settings {expectedVersion: 3, ...}
    API->>DB: BEGIN, lock row, check version 3, UPDATE to version 4, COMMIT
    alt Redis reachable
      API->>RD: setIfNewer(key, version 4)   (Lua, atomic)
      API-->>UI: 200 {cache: {refreshed: true}}
    else Redis unreachable
      API->>API: queue "delete key" for when Redis returns
      API-->>UI: 200 {cache: {refreshed: false, invalidationQueued: true}}
    end
```

### The caching patterns used

| Pattern | What it does here |
|---|---|
| **Cache-aside (read-through)** | Reads try Redis first; a miss loads from PostgreSQL and fills Redis |
| **Write-through with a version guard** | A save commits to PostgreSQL first, then writes the new value to Redis with an atomic Lua script that **refuses to replace a newer version with an older one**. So a slow reader that loaded version 5 can never overwrite version 6 |
| **Explicit invalidation** | `DELETE /settings/cache`, and the fallback when a write-through can't reach Redis |
| **Queued invalidation** | If Redis is down at write time, the key is remembered and deleted *before Redis serves anything again* (a recovery hook runs first), so an outage can never leave a stale copy behind |
| **TTL with jitter** | Every entry expires (default 300 s, `SETTINGS_CACHE_TTL_SECONDS`) ±10 %, so tenants don't all expire at the same instant. The TTL is the safety net behind everything else |
| **Single-flight** | 25 simultaneous cold reads cause **one** database query (tested). The shared load re-checks Redis first, which closes a race where a request that saw a miss just before another load finished would trigger a second load |
| **Fail-fast + circuit breaker** | No offline queue and a 150 ms command timeout, so a dead Redis costs a request milliseconds, not seconds. After 3 consecutive failures Redis is skipped for 5 s, then probed again |
| **Key design** | `slotwise:v1:tenant:<tenantId>:settings`. The tenant comes from the signed session, never from user input, and the id is part of the key, so one tenant can't read or poison another's entry. `v1` lets a future format change roll out without clashing with old entries |
| **Corruption tolerance** | A garbled cached value is never served: it is dropped, counted and reloaded from the database |

### Coherency guarantees

What the tests assert (`npm run test:cache`):

1. **Invariant:** whenever an entry exists, it equals what PostgreSQL says (checked after every operation).
2. After a save, **every reader immediately sees the new value**, served from the cache.
3. The cache **never goes backwards** (version guard), even when a stale reader finishes after a newer write.
4. Two admins saving at once: exactly one wins, the other gets `409 EDIT_CONFLICT`; cache, database and winner agree.
5. A write made while Redis was unreachable cannot be served stale after recovery.
6. Tenants are isolated: saving in one never touches another's entry.
7. Failed or rejected writes (validation, permissions, stale version) change nothing.

**Honest bound:** if Redis is down at the moment of a write *and the API process restarts before Redis returns*, the "delete this key" note (kept in memory) is lost; the stale copy then lives until its TTL expires (at most ~5 minutes). Everything else is immediate.

### Graceful degradation

| Layer | Redis is down | What the user sees |
|---|---|---|
| **API reads** | Falls back to PostgreSQL; `X-Cache: BYPASS` | Nothing breaks. Settings still load |
| **API writes** | The database write is not blocked by the cache; the response says `refreshed: false, invalidationQueued: true` | *"Saved. The cache is offline and will catch up"* |
| **Booking rules** | Read from PostgreSQL instead | Bookings are validated exactly the same |
| **Health** | `GET /api/health` stays `200` with `"redis":"down"` (PostgreSQL is required, Redis is not) | Load balancers don't restart a healthy API |
| **Inspector** | `GET /settings/cache` still answers and reports the outage | The panel shows *Redis unreachable* |
| **Reconnect** | Automatic, with backoff, forever; log lines only on state changes (no spam) | The panel recovers by itself |
| **Frontend** | Amber banner, everything editable; the last settings seen are also kept in `localStorage`, so if the **API itself** can't be reached the page shows that copy with a *"Showing your last saved copy"* banner | Never a blank or broken page |
| **No `REDIS_URL`** | Caching is simply off (`X-Cache: DISABLED`) | *"Caching not enabled"* |

### Settings UI

`/app/settings` (owner and admin; members don't see it). Two sections plus the cache panel:

| Setting | Rule | Used for |
|---|---|---|
| Organization name | 2 to 80 characters | The name shown in the app |
| Time zone | Any valid IANA zone | Stored with the organization |
| Default booking length | 5 to 480 minutes | New-booking form: end time |
| Minimum notice | 0 to 720 hours | **Enforced** when bookings are created or rescheduled (`422` on `startsAt`) |
| Book up to | 1 to 730 days ahead | **Enforced** the same way |
| Opens / Closes | `HH:MM`, closing after opening | New-booking form: start time |

**Save states** (top right, always visible): *All changes saved (last saved by …)* → *Unsaved changes* → *Saving…* → *Saved* (with whether the cache was refreshed) → or *Couldn't save* / *Out of date* (someone saved first: **Load the latest settings**). A bar with **Save changes / Discard** appears while there are edits, and the browser warns before you close the tab with unsaved edits. All validation errors are shown together, and the server re-validates everything.

**Cache status** (the side panel): where the last read came from (*Served from cache* / *Read from database, now cached* / *Cache offline: read from database* / *Caching not enabled*), Redis connection state, the cached entry's version and a live **expires in m:ss** countdown, counters (hits, misses, bypassed, cleared) and a **Reload from database** button.

---

## Testing

```bash
# from server/  (API running + database seeded)
npm run test:isolation   # 9 Row-Level Security checks
npm run test:api         # 13 checks: idempotency, validation, roles, cross-tenant 404s
npm run test:billing     # 27 checks: webhook signatures, duplicates, ordering, failures (fake Stripe client)
npm run test:realtime    # 19 checks over real WebSockets, including the three REST-vs-live-notes cases
npm run test:cache       # 18 checks against real Redis, including a kill and restart
npm run test:cluster     # 10 checks: two API instances sharing Redis (needs `redis-server` on the PATH, otherwise skipped)
npm run test:migration   # 4 checks on 100,000 rows in a throwaway database (owner needs CREATEDB)
npm test                 # all of the above
npm run lint

# from client/
npm test                 # 44 tests in 8 files
npm run lint

# from e2e/  (the app must already be running)
npm install
npx playwright install chromium
npm test                                                # against http://localhost:5173
$env:E2E_BASE_URL="http://localhost:8080"; npm test     # PowerShell, against Docker
```

The browser tests create bookings and change settings, so run them on demo data only. Server tests are for a development database, never production.

**CI** (`.github/workflows/ci.yml`) runs lint, the server and client tests and the build with PostgreSQL and Redis, then starts the Compose stack and runs the browser tests, including with two API instances.

### What has and has not been verified

| | |
|---|---|
| Run on a Linux sandbox | all server and client tests, lint, the build, browser tests, the 100k migration test, migrations with a non-superuser database owner |
| Docker Compose | rehearsed with **substitute images** built from the sandbox's own system (Ubuntu, Node 22). The official `node:20-alpine`, `postgres:16-alpine`, `redis:7-alpine` and nginx images were **not** tested |
| Not yet run | the GitHub Actions workflow (its first run is the real test of the official images), Windows, a cloud deployment, real Stripe calls in Week 6 |

### Known dependency advisories

`npm audit` reports issues in `zod` and `react-router` (production) and in the Vite and Vitest tooling (development). The fixes are major upgrades, so they were not forced in the final week. The affected features are not used as far as I checked (no large collection schemas; redirects go to fixed paths; no server-side rendering).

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
| `CLIENT_ORIGIN` | Allowed CORS origin and reset-link base |
| `PORT`, `NODE_ENV` | API port and mode |
| `REDIS_URL` | *(optional)* `redis://localhost:6379` (or `rediss://…` with credentials). Empty = caching off |
| `REDIS_PORT` | Host port for the Compose Redis service (default 6379) |
| `SETTINGS_CACHE_TTL_SECONDS` | Lifetime of a cached settings entry, 1 to 3600 (default 300) |
| `LOG_LEVEL` | `info` by default |
| `TRUST_PROXY` | Reverse proxies in front of the API (Compose: 1) |
| `COOKIE_SECURE` | Secure cookies; on by default in production, off in Compose for plain http |
| `LOG_RESET_LINKS` | Print password-reset links (there is no email provider) |
| `AUTH_RATE_LIMIT` / `BOOKING_RATE_LIMIT` | Override the rate limits |
| `WEB_PORT`, `PUBLIC_URL`, `SEED_DEMO_DATA` | Compose only. Set `SEED_DEMO_DATA=false` for anything public |
| `STRIPE_SECRET_KEY` | *(optional)* `sk_test_…` or `rkcs_test_…`; enables Checkout, plan changes, portal, sync |
| `STRIPE_WEBHOOK_SECRET` | *(optional)* `whsec_…`; enables the webhook endpoint |
| `STRIPE_PORTAL_CONFIGURATION_ID` | *(optional)* `bpc_…`; printed by `npm run stripe:setup` |

Docker Compose overrides the connection URLs so the hosts are `db` and `redis`.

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
├── docker-compose.yml          # db + redis + migrate + server + web
├── docker-compose.dev.yml      # hot-reload override
├── .github/workflows/ci.yml
├── docs/                       # MIGRATIONS, DEPLOYMENT, roadmap, handoff, Week 6 instructions, Postman
├── e2e/                        # Playwright browser tests
├── .env.example
├── server/
│   ├── Dockerfile
│   ├── scripts/                # verify-isolation.js, verify-bookings-api.js, verify-billing.js, verify-realtime.js, verify-cache.js, verify-cluster.js, verify-migration.js, seed-large.js, stripe-setup.js
│   └── src/
│       ├── config/env.js       # Zod env validation
│       ├── db/
│       │   ├── migrations/     # 001_init, 002_rls, 003_idempotency_and_booking_rules, 004_billing, 005_collab_notes, 006_tenant_settings, 007 (expand), 008 (contract)
│       │   ├── pool.js         # runtime pool + withTenant() + resolveTenant()
│       │   ├── admin.js        # owner pool (migrate/seed only)
│       │   ├── online.js       # lock timeouts, retries, concurrent index
│       │   ├── migrate.js      # tiny migration runner (+ creates app_user)
│       │   └── seed.js
│       ├── cache/              # redis.js (connection manager: fail-fast, circuit breaker, reconnect), settingsCache.js (patterns), index.js
│       ├── settings/           # schema.js (Zod + defaults), store.js (PostgreSQL read/write), rules.js (booking window)
│       ├── realtime/           # server.js (upgrade auth, sockets, heartbeat), rooms.js (Yjs rooms), notesStore.js (locked saves), bus.js (Redis Pub/Sub)
│       ├── ops/                # health, logging, rate limiting
│       ├── billing/            # plans.js, stripeClient.js, sync.js (subscription/invoice upserts), webhooks.js (event processor)
│       ├── lib/                # schemas, bookingSchemas, idempotency, retry, HttpError, asyncRouter
│       ├── middleware/         # auth, validate, errorHandler
│       ├── routes/             # auth.js, tenants.js, bookings.js, billing.js, webhooks.js
│       ├── app.js
│       └── index.js
└── client/
    ├── Dockerfile
    ├── nginx.conf, security-headers.conf
    ├── tests/                  # unit + jsdom UI tests (notes, billing, conflict, provider, ytext binding)
    └── src/
        ├── components/         # AppLayout, Modal, BookingFormModal, BookingDetailModal, BillingBits, CollaborativeNotes, PresenceAvatars, ConnectionBanner, SaveIndicator, CachePanel, States, Field, ...
        ├── lib/                # api (retry), toast, dates, money, useApi, useBilling, useCollabNotes, ytextBinding, useOnline, SettingsContext, useCacheStatus, settingsSchema, validation, useForm, AuthContext, BookingsContext
        └── pages/              # Calendar, BookingsList, Billing, Plans, Settings, Onboarding, Login, Register, ForgotPassword, ResetPassword
```
---

## Design decisions

- **RLS over "remember to add WHERE tenant_id".** Application-level filters fail silently the day someone forgets one. RLS moves the guarantee into the database.
- **Two database roles.** Superusers and table owners bypass RLS, so the API runs as a limited `app_user`; only migrations use the owner.
- **Transaction-local tenant setting** (`set_config(…, true)`) is safe with connection pooling.
- **`SECURITY DEFINER` resolver** instead of a permissive policy: login needs to find a tenant before it has a tenant context, and this exposes the minimum possible surface.
- **Composite foreign keys** protect integrity across tenants, beyond what RLS alone provides.
- **httpOnly cookie sessions** rather than `localStorage` tokens, to keep tokens out of reach of XSS.
- **A small hand-written migration runner:** plain SQL for ordinary changes, JavaScript for online ones that need batches and many short transactions.
- **Liveness checks nothing external,** so a database outage does not restart healthy API containers.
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
- **The cache is an accelerator, never a dependency.** Every Redis call goes through one wrapper that turns *any* failure into "use PostgreSQL", fails fast instead of waiting, and stops hammering a sick Redis (circuit breaker). Availability of the app never depends on Redis.
- **Delete-on-write is not enough, so writes are version-guarded.** The classic race (a slow reader re-caches an old value after a writer invalidated) is closed by an atomic compare-and-set on the version, instead of hoping the timing is kind.
- **TTL is the backstop, not the plan.** Correctness comes from invalidation and the version guard; the TTL only bounds the damage of whatever can't be foreseen.
- **Settings are used by the hot path** (booking validation), so the cache has a real job instead of being decoration.
- **A CRDT (Yjs) for notes, optimistic locking for the form.** Shared free text needs merging without conflicts; a structured form is better served by "reject if someone saved first". Using each where it fits avoids both lost edits and edit-locks.
- **The server stamps identities.** Anything a client says about *who it is* is untrusted, so presence data is overwritten with what the session proves.
- **Saving is confirmed with state vectors, not timers.** The "All changes saved" label is true: it appears only after the server reports it stored the client's last operation.
- **Plain text mirrored next to the CRDT.** `bookings.notes` stays a normal column, so search, lists, exports and the REST API need no CRDT knowledge, and the CRDT can be rebuilt from it.
- **Reuse the battle-tested protocol** (`y-websocket` message format) with a hand-written, small, authenticated server, instead of the library's unauthenticated demo server.
- **Zod on both sides** gives instant UX feedback while the server stays the source of truth.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Invalid environment variables` on boot | Copy `.env.example` to `.env` and fill the listed variables |
| `port 5432 is already allocated` | A local PostgreSQL is running. Stop it or set `POSTGRES_PORT=5433` in `.env` |
| `password authentication failed for user "postgres"` (no Docker) | Make `DATABASE_ADMIN_URL` use the password you set during installation |
| Changed `.env` but DB still uses old password | The volume keeps the first password: `docker compose down -v` then `up --build` |
| Hot reload not working on Windows | Already handled with polling; use the dev override and `docker compose -f docker-compose.yml -f docker-compose.dev.yml restart web` |
| `/api` calls fail in the browser | Confirm `/api/ready` responds (port 4000 in development, 8080 with Compose) |
| `/api/ready` says `"migrations":"pending"` | Run `npm run migrate` |
| Sign-in does not stick on a production build over plain http | Set `COOKIE_SECURE=false` (local only) |
| `relation "idempotency_keys" does not exist` | Run the new migration: `npm run migrate` (Docker does this on start) |
| Billing page says "Stripe isn't configured" | Add `STRIPE_SECRET_KEY` to `.env` and restart the API |
| `The Pro monthly price doesn't exist in Stripe yet` | Run `npm run stripe:setup` once |
| Paid, but the plan stays Free | Make sure `stripe listen` is running and `STRIPE_WEBHOOK_SECRET` is set (restart the API). Or press **Refresh from Stripe** |
| Webhook returns `400 INVALID_SIGNATURE` | The `whsec_` in `.env` doesn't match the running `stripe listen`. Copy the one it printed, then restart |
| Settings page says *Cache offline* / health shows `"redis":"down"` | Redis isn't running or `REDIS_URL` is wrong. Start it (see *Running Redis*) or leave `REDIS_URL=` empty. The app works either way |
| `Invalid environment variables ... REDIS_URL` | It must start with `redis://` or `rediss://` (or be empty) |
| Settings changes don't show in another browser immediately | They follow within ~30 s (polling) or on focus; the cache itself is refreshed instantly on save |
| Notes say *Connecting…* forever | The API isn't running, or the `/ws` proxy isn't active: restart `npm run dev` in `client`. Check the API log for `[notes]` lines |
| WebSocket `403` in the browser console | The page's origin doesn't match `CLIENT_ORIGIN` in `.env` (production), or you opened it on a different port |
| WebSocket `401` | Your session expired; sign in again |
| Notes box is empty after switching bookings | Each booking has its own document; the box fills as soon as it says *All changes saved* |
| Calendar looks empty | Seed bookings are dated relative to the day you seeded. Run `npm run seed:reset`, or create some |

---

## Roadmap

- [x] **Week 1:** Architecture, multi-tenant schema, RLS, auth UI
- [x] **Week 2:** Idempotent booking APIs, error schema, Postman collection, calendar/list UI, toasts and retry
- [x] **Week 3:** Stripe subscriptions, pricing page, checkout, billing history, signed and idempotent webhooks with retries
- [x] **Week 4:** Real-time collaborative notes (WebSockets + Yjs CRDT), presence and typing indicators, auto-save status, optimistic concurrency, reconnection and offline handling, multi-user tests
- [x] **Week 5:** Redis tenant-settings cache with invalidation and graceful degradation, admin settings page, save-state and cache-status indicators, coherency tests
- [x] **Week 6:** zero-downtime migration, 404/500 and empty states, production Docker stack, health checks, build optimization, CI
- [ ] **Next:** cloud deployment, real password-reset email, plan-limit enforcement, offline notes in IndexedDB, dependency upgrades

Mentor feedback: [docs/FEEDBACK_AND_ROADMAP.md](docs/FEEDBACK_AND_ROADMAP.md). Handoff for a new engineer or AI: [docs/AI_HANDOFF.md](docs/AI_HANDOFF.md).
