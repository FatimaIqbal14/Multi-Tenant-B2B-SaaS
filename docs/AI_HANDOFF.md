# Slotwise: complete handoff

For an engineer or AI assistant that has **no access to the conversation** this project was built in. Read sections 0 to 2 first; the rest is reference.

**Legend used throughout**

| Marker | Meaning |
|---|---|
| ✅ | Verified: I ran it or read it in the repository during the last session |
| ⚠️ UNSURE | I could not verify it, or I am working from memory/assumption. Check before relying on it |
| 🐞 | Known bug or gap |

Snapshot date: **20 December 2026** (end of Week 5). Everything below describes the working copy at that moment.

---

## Week 6 update (25 December 2026). Read this first; it overrides older statements below.

Built: online migration 007/008 (`docs/MIGRATIONS.md`), 404/500 and empty states, production Docker stack, `/health` and `/ready`,
Pino logging, Redis rate limiting, live notes across instances (`realtime/bus.js`, `notesStore.js`), code splitting, CI, Playwright, ESLint.

Passing on a Linux sandbox: `npm test` in server (isolation, API, billing, realtime, cache, cluster, migration), client tests and build, lint.

Not verified: official Docker images (only substitutes), GitHub Actions, Windows, cloud deployment.

Next: confirm the CI run is green on GitHub and fix what it finds; exit survey (Fatima only); submit; apply to Parallax; deploy (`docs/DEPLOYMENT.md`).

---

## Contents

0. [Status at a glance](#0-status-at-a-glance)
1. [Purpose and context](#1-purpose-and-context)
2. [How work is delivered](#2-how-work-is-delivered)
3. [Tech stack](#3-tech-stack)
4. [Repository structure](#4-repository-structure)
5. [Running, testing, tooling](#5-running-testing-tooling)
6. [Environment variables](#6-environment-variables)
7. [Database](#7-database)
8. [Backend](#8-backend)
9. [Stripe](#9-stripe)
10. [Real-time notes (WebSocket)](#10-real-time-notes-websocket)
11. [Redis cache and settings](#11-redis-cache-and-settings)
12. [Frontend](#12-frontend)
13. [Tests](#13-tests)
14. [History, week by week](#14-history-week-by-week)
15. [Plans: Week 6 and remaining work](#15-plans-week-6-and-remaining-work)
16. [Known bugs and limitations](#16-known-bugs-and-limitations)
17. [Unverified assumptions (consolidated)](#17-unverified-assumptions-consolidated)
18. [Gotchas for the next assistant](#18-gotchas-for-the-next-assistant)

---

## 0. Status at a glance

| Week | Topic | Built | Delivered to the user | Pushed to GitHub |
|---|---|---|---|---|
| 1 | Architecture, multi-tenant schema, RLS, auth UI | ✅ | ✅ `slotwise-week1.zip` | ✅ (user confirmed) |
| 2 | Idempotent booking APIs, error schema, calendar UI, toasts/retry | ✅ | ✅ `slotwise-week2.zip` | ✅ (user showed the push output) |
| 3 | Stripe subscriptions, webhooks, pricing and billing UI | ✅ | ✅ `slotwise-week3.zip` | ⚠️ UNSURE: user was given the push commands; no output was shown |
| 4 | Real-time collaborative notes (Yjs), presence, optimistic locking | ✅ | ✅ `slotwise-week4.zip` | ⚠️ UNSURE: same |
| 5 | Redis settings cache, settings UI, graceful degradation | ✅ | being delivered with this handoff as `slotwise-week5.zip` | not yet |
| 6 | **Unknown.** The user has said it is open on the portal but has not pasted the task | ❌ | ❌ | ❌ |

**Test status, last run (all passing, in a sandbox with real PostgreSQL 16 and real Redis 7):**
isolation 9, bookings API 13, billing 27, real-time 15, cache 18 (82 server checks) · client 41 tests in 7 files · production build OK. ✅

**Things never exercised:** Docker Compose, a real browser session by the assistant, real calls to Stripe's servers, GitHub Actions (none exists), any cloud deployment. See [section 17](#17-unverified-assumptions-consolidated).

---

## 1. Purpose and context

### The product

**Slotwise**: a multi-tenant SaaS booking platform. Each organization ("tenant") signs up, gets a private calendar, manages bookings with its team, pays for a plan through Stripe, edits booking notes together in real time, and configures organization settings.

### Why it exists

It is the capstone of a remote internship run by **Parallax Labs** (a 6-week program, "Multi-Tenant B2B SaaS", weekly deliverables). The assignment says Parallax evaluates the **final product, not the tools**; each week requires a GitHub link to **one repository** whose `README.md` is updated every week (submissions without an updated README are rejected).

The overall brief lists: tenant onboarding with subdomains, admin dashboard, booking calendar with validation, tenant isolation (PostgreSQL RLS), idempotent API preventing double bookings, Stripe subscriptions, real-time collaborative notes (Yjs) with presence, Redis cache for tenant configuration with invalidation, zero-downtime migrations, and one-command Docker Compose.

### The user

- **Fatima Iqbal**, a student on Windows 10/11, in Pakistan. GitHub: `FatimaIqbal14`; repository **https://github.com/FatimaIqbal14/Multi-Tenant-B2B-SaaS** (public, branch `main`). ✅ (from push output)
- She chose React + Express + PostgreSQL. She asked for a **teaching style**: she wants to learn and eventually rebuild the project herself with the assistant as a teacher. Only Lesson 1, and a partial Lesson 2 (installing PostgreSQL), were taught. The teaching track is **paused**; deadlines forced "build it for me, teach later".
- **Constraints she has:** Docker Desktop did not work (virtualization error), so she runs PostgreSQL natively and has never run `docker compose`. ⚠️ UNSURE whether she fixed Docker later (she said her coach would help). Stripe does not support merchants in Pakistan, so she used a **Stripe CLI sandbox** (`stripe sandbox create`), which expires after 7 days. She wants to be **hired by Parallax Labs** after the internship.
- She is not a seasoned developer: explain commands step by step, give **PowerShell** commands, and never assume tools are installed.

### Parallax's feedback (received after Week 4)

Full text and an analysis against the code are in [`docs/FEEDBACK_AND_ROADMAP.md`](FEEDBACK_AND_ROADMAP.md). Summary: strengths were RLS isolation, webhook exactly-once processing, and the Yjs/WebSocket architecture. Improvements: scale WebSockets with Redis Pub/Sub, close the REST-vs-CRDT notes edge case, add CI (GitHub Actions with Postgres + Redis), observability (Pino, `/health` + `/ready`, Redis-backed rate limiting) and deployment practice. There is **no guaranteed job**; after Weeks 5 and 6 she may apply on the Careers page or send repo + CV to Parallax Support.

---

## 2. How work is delivered

This process has been identical every week; keep it unless the user asks otherwise.

1. The user pastes the week's task. The assistant extends the **existing** code (never restarts).
2. The assistant builds, **runs the tests for real**, updates `README.md` (a requirement), and produces a **full-project zip** (`slotwise-weekN.zip`) with: no `node_modules`, no `dist`, no `.env`, no `venv`, and **no stray folders** (a folder literally named `{server` appeared once because of brace expansion in `/bin/sh`; always `rm -rf "{server"` before zipping).
3. The user unzips **over** her project folder (`D:\Coding Projects\Parallax_Internship`), runs `npm install` in `server` and `client`, `npm run migrate`, restarts, then `git add . && git commit && git push` to the same repo, and submits the repo link.
4. After pushing she pastes the link into the portal.

Commit history on GitHub started with a Week 1 commit (`922d90a`); she attached her local folder to it with `git fetch origin && git reset origin/main`. ✅

---

## 3. Tech stack

| Layer | Technology (versions as pinned in `package.json`) |
|---|---|
| Runtime | Node.js 20 in Docker; the sandbox used Node 22 and everything passed. ⚠️ UNSURE which Node the user has |
| Backend | Express `^4.19.2` (ES modules), `zod ^3.23.8`, `jsonwebtoken ^9`, `bcryptjs ^2.4.3`, `helmet ^7`, `cors ^2`, `cookie-parser`, `express-rate-limit ^7`, `dotenv` |
| Database | PostgreSQL 16 via `pg ^8.12`; plain SQL migrations, own runner |
| Payments | `stripe` **17.7.0 (exact)**, API version `2025-02-24.acacia` (deliberately pinned; see section 9) |
| Cache | Redis 7 via `ioredis` **5.11.1 (exact)** |
| Real time | `ws` 8.23.2, `yjs` 13.6.33, `y-protocols` 1.0.7, `lib0` 0.2.121; `y-websocket` **3.1.0** (client side; also a server devDependency for tests) |
| Frontend | React `^18.3.1`, React Router `^6.26`, Vite `^5.4`, Tailwind CSS `^3.4`, `zod`, `yjs`, `y-websocket` |
| Tests | Node `assert` scripts for the server; Vitest `^2.1.9` + jsdom + Testing Library for the client |
| Infra | Docker Compose: `db` (postgres:16-alpine), `redis` (redis:7-alpine), `server`, `client` ⚠️ never run |

Why some versions are pinned: newer majors (`stripe` 23.x with API `2026-11-18`, `ioredis` 6.x) were newer than the assistant's knowledge, so it pinned versions it could reason about exactly.

---

## 4. Repository structure

```
slotwise/
├── README.md                    Long, current; mermaid diagrams, API reference, setup, troubleshooting
├── docker-compose.yml           db, redis, server, client (never run) ⚠️
├── .env.example                 All variable NAMES with dev defaults (copy to .env)
├── .gitignore                   node_modules, dist, .env, (venv/.venv must be added by the user)
├── docs/
│   ├── FEEDBACK_AND_ROADMAP.md  Parallax feedback + remaining work + CI starter + scaling design
│   ├── AI_HANDOFF.md            this file
│   └── postman/slotwise.postman_collection.json   Weeks 2-5 requests with test scripts
├── server/
│   ├── Dockerfile, .dockerignore, package.json
│   ├── scripts/
│   │   ├── verify-isolation.js  RLS attacks (9 checks)
│   │   ├── verify-bookings-api.js  live API: idempotency, validation, RBAC (13) [needs API running]
│   │   ├── verify-billing.js    in-process, fake Stripe + REAL signatures (27)
│   │   ├── verify-realtime.js   real WebSockets + Yjs clients (15)
│   │   ├── verify-cache.js      real Redis coherency + degradation (18)
│   │   └── stripe-setup.js      creates products/prices/portal config in the user's Stripe account
│   └── src/
│       ├── index.js             listen + attach WebSocket + graceful shutdown
│       ├── app.js               middleware order, route mounting, /api/health
│       ├── config/env.js        Zod-validated environment (exits on invalid)
│       ├── db/                  pool.js (withTenant, withTransaction, setTenant, resolveTenant), admin.js, migrate.js, seed.js, migrations/001..006
│       ├── lib/                 asyncRouter, httpError, schemas (auth), bookingSchemas, idempotency, retry
│       ├── middleware/          auth (cookie + requireAuth), validate (Zod), errorHandler (standard envelope)
│       ├── routes/              auth, tenants, bookings, billing, webhooks, settings
│       ├── billing/             plans, stripeClient, sync (subscription/invoice upserts), webhooks (event processor)
│       ├── realtime/            server.js (upgrade, auth, sockets), rooms.js (Yjs rooms, saving, awareness)
│       ├── cache/               redis.js (manager), settingsCache.js (patterns), index.js (singletons)
│       └── settings/            schema.js (Zod + defaults), store.js (DB read/write), rules.js (booking window)
└── client/
    ├── Dockerfile, .dockerignore, index.html, vite.config.js, vitest.config.js, tailwind/postcss config, package.json
    ├── tests/                   app, billing, conflict, notes, provider, settings, ytextBinding + setup.js
    └── src/
        ├── main.jsx, App.jsx, index.css
        ├── pages/               Login, Register, Onboarding, ForgotPassword, ResetPassword,
        │                        CalendarPage, BookingsListPage, BillingPage, PlansPage, SettingsPage
        ├── components/          Alert, AppLayout, AuthLayout, BillingBits, BookingDetailModal, BookingFormModal,
        │                        BookingRow, CachePanel, CollaborativeNotes, ConnectionBanner, Field, Modal,
        │                        OrgField, PresenceAvatars, SaveIndicator, States, StatusPill
        └── lib/                 api, AuthContext, BookingsContext, SettingsContext, colors, dates, money,
                                 settingsSchema, toast, useApi, useBilling, useCacheStatus, useCollabNotes,
                                 useForm, useOnline, validation, ytextBinding
```
✅ generated from the working tree. There is **no** `.github/` folder (no CI) and no `.git` in the sandbox copy.

---

## 5. Running, testing, tooling

### Local (what the user does, Windows, no Docker)

```powershell
# PostgreSQL 16 installed natively; database "slotwise" created
copy .env.example .env        # then fill passwords / JWT_SECRET (32+ chars)
cd server; npm install; npm run setup      # = migrate + seed
npm run dev                                 # API on :4000
cd ..\client; npm install; npm run dev      # UI on :5173 (proxies /api and /ws to :4000)
```

Optional Redis: Docker (`docker run -d -p 6379:6379 redis:7-alpine`), Memurai on Windows, WSL, or leave `REDIS_URL=` empty (caching off; everything works). Stripe: see section 9.

### Docker Compose (written, ⚠️ never executed)

`docker compose up --build`: starts `db` (healthcheck), `redis`, `server` (runs `npm run setup && npm run dev`), `client` (Vite with `API_PROXY_TARGET=http://server:4000`).

### Server scripts

`dev` (node --watch), `start`, `migrate`, `seed`, `seed:reset` (TRUNCATE tenants CASCADE then reseed), `setup`, `stripe:setup`, `test:isolation`, `test:api`, `test:billing`, `test:realtime`, `test:cache`, `test` (all five in sequence).

### Client scripts

`dev`, `build`, `preview`, `test` (`vitest run`).

### Test prerequisites

- `test:isolation`, `test:billing`, `test:realtime`, `test:cache` run the app **in-process**; they need PostgreSQL (migrated and seeded). `test:cache` also needs Redis (without it, coherency checks print `SKIPPED` and the degradation checks still run).
- `test:api` and the client's `app.test.jsx` need the **API running on :4000** and seeded data.
- The tests modify seeded rows and restore them; run `npm run seed:reset` if state looks odd.

### Seed data (dev only)

Organizations: `brightside-dental`, `northwind-physio`, `atlas-coworking`. Accounts per org: `owner@<org-short>.test`, `admin@…`, and a member (`frontdesk@brightside.test`, `therapist@northwind.test`, `community@atlas.test`). Owners: `owner@brightside.test`, `owner@northwind.test`, `owner@atlas.test`. All seeded accounts share the documented dev password in `README.md` (`Password123!`). All start on the `free` plan. Brightside has custom booking settings (45 min, 08:00 to 18:00, 180 days ahead); Northwind (30 min, 08:30 to 17:30).

---

## 6. Environment variables

Names only. Validated in `server/src/config/env.js` (✅) and listed in `.env.example` (✅). The server loads the repo-root `.env`; Docker Compose injects the same names.

| Name | Used by | Required? | Notes |
|---|---|---|---|
| `NODE_ENV` | server | default `development` | `development` / `test` / `production`. Affects cookie `secure` and the WebSocket origin rule |
| `PORT` | server | default 4000 | |
| `CLIENT_ORIGIN` | server | default `http://localhost:5173` | CORS, WebSocket origin check, Stripe redirect URLs, password-reset link base |
| `DATABASE_URL` | server runtime | **yes** | connects as the restricted role `app_user` (RLS applies) |
| `DATABASE_ADMIN_URL` | migrate, seed, tests | **yes** | owner/superuser; never used by request handlers |
| `APP_DB_PASSWORD` | migrate | **yes** (min 8) | password set for `app_user` by the migration runner |
| `JWT_SECRET` | server | **yes** (min 32) | signs the session cookie |
| `JWT_EXPIRES_IN` | server | default `7d` | |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | Docker Compose `db` | for Compose | |
| `STRIPE_SECRET_KEY` | server | optional | accepted prefixes `sk_`, `rk_`, `rkcs_` + `test`/`live` |
| `STRIPE_WEBHOOK_SECRET` | server | optional | `whsec_…` printed by `stripe listen` |
| `STRIPE_PORTAL_CONFIGURATION_ID` | server | optional | `bpc_…` printed by `npm run stripe:setup` |
| `REDIS_URL` | server | optional | `redis://` or `rediss://`; empty disables the cache |
| `REDIS_PORT` | Docker Compose `redis` | optional | host port |
| `SETTINGS_CACHE_TTL_SECONDS` | server | default 300 (1 to 3600) | |
| client: `API_PROXY_TARGET`, `VITE_USE_POLLING` | Vite dev server | Compose only | default proxy target `http://localhost:4000` |

Blank strings in `.env` count as "not set" for the optional ones.

---

## 7. Database

PostgreSQL 16. Migrations are plain SQL in `server/src/db/migrations/`, applied in filename order by `db/migrate.js`, tracked in `schema_migrations`. The runner first creates/updates the role **`app_user`** (`LOGIN`, `NOSUPERUSER`, `NOBYPASSRLS`) using `APP_DB_PASSWORD`. ✅

### Tenancy model

Shared database, shared schema; every tenant-owned table has `tenant_id`. The API sets a **transaction-local** setting `app.current_tenant` (`set_config(..., true)`) inside every request transaction (`withTenant()` in `db/pool.js`). Policies compare `tenant_id` to `app_current_tenant()`. RLS is `ENABLE`d (not `FORCE`d): the API uses a **different, non-owner role**, so policies bind it, while the owner role (migrations/seed/tests) is unaffected. ✅

### Tables

| Table | Key columns | Notes |
|---|---|---|
| `tenants` | `id uuid`, `name`, `slug` (unique; regex `^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$`), `plan` (`free`/`pro`/`enterprise`), `timezone`, `settings jsonb` (CHECK is an object), `stripe_customer_id` (unique), `settings_version int`, `settings_updated_at`, `settings_updated_by_name`, `created_at`, `updated_at` | policy: `id = app_current_tenant()`. `plan` is derived from the subscription, never set by hand |
| `roles` | `id`, `tenant_id`, `name` (`owner`/`admin`/`member`), `description`; UNIQUE `(tenant_id,name)`, `(tenant_id,id)` | per-tenant |
| `users` | `id`, `tenant_id`, `role_id`, `email` (CHECK lowercase), `name`, `password_hash` (bcrypt), `is_active`, `last_login_at`, timestamps; UNIQUE `(tenant_id,email)`, `(tenant_id,id)`; composite FK `(tenant_id,role_id)→roles` | same email can exist in two tenants |
| `bookings` | `id`, `tenant_id`, `created_by`, `title`, `client_name`, `client_email`, `starts_at`, `ends_at`, `status` (`pending`/`confirmed`/`cancelled`), `notes`, `version int`, timestamps; CHECK `ends_at > starts_at` and duration ≤ 24 h; composite FK `(tenant_id,created_by)→users` | `notes` is a plain-text snapshot of the live Yjs document |
| `password_reset_tokens` | `id`, `tenant_id`, `user_id`, `token_hash` (SHA-256, unique), `expires_at`, `used_at` | 1 hour, single use |
| `idempotency_keys` | PK `(tenant_id, key)`, `user_id`, `request_hash`, `response_status`, `response_body jsonb`, `created_at` | purged after 24 h on each create |
| `subscriptions` | PK `tenant_id`, `stripe_subscription_id` (unique), `stripe_item_id`, `stripe_price_id`, `plan`, `interval` (`month`/`year`), `status`, `cancel_at_period_end`, `current_period_end` | one live subscription per tenant |
| `invoices` | `id text` (Stripe invoice id), `tenant_id`, `stripe_subscription_id`, `number`, `status`, `currency`, `total`/`amount_due`/`amount_paid` (cents), `billing_reason`, `description`, `hosted_invoice_url`, `invoice_pdf`, `period_start`, `period_end`, `created_at` | drafts are not stored |
| `stripe_events` | `id text` (evt_…), `type`, `status` (`processing`/`processed`/`failed`), `attempts`, `last_error`, `received_at`, `processed_at` | **global**; RLS enabled with **no policy** and `REVOKE ALL FROM app_user`: reachable only via the functions below |
| `booking_note_docs` | PK `booking_id`, `tenant_id`, `state bytea` (Yjs update), `updated_at`; composite FK to bookings `ON DELETE CASCADE` | |
| `schema_migrations` | `name`, `applied_at` | created by the runner |

Triggers `set_updated_at` on tenants, users, bookings, subscriptions, invoices.

### RLS policies and functions

- Policy name `tenant_isolation` (USING and WITH CHECK on the tenant column) on: `tenants` (by `id`), `roles`, `users`, `bookings`, `password_reset_tokens`, `idempotency_keys`, `subscriptions`, `invoices`, `booking_note_docs`. ✅
- `app_current_tenant()`: `NULLIF(current_setting('app.current_tenant', true), '')::uuid`; no context returns NULL which matches no rows (fails closed).
- `resolve_tenant(slug)` **SECURITY DEFINER**: the only way to look up a tenant before login (returns `id, name, slug`).
- Webhook helpers, all **SECURITY DEFINER**, `EXECUTE` granted to `app_user` only: `stripe_event_begin(id,type)` (insert + `FOR UPDATE` lock; returns `'duplicate'` or `'process'`), `stripe_event_done(id)`, `stripe_event_failed(id,type,error)`, `tenant_id_for_stripe_customer(customer)`.

### Migrations

| File | Adds |
|---|---|
| `001_init.sql` | tenants, roles, users, bookings, password_reset_tokens, indexes, `set_updated_at` and triggers |
| `002_rls.sql` | grants to `app_user`, `app_current_tenant()`, policies, `resolve_tenant()` |
| `003_idempotency_and_booking_rules.sql` | `idempotency_keys` (+RLS), bookings duration CHECK, status index |
| `004_billing.sql` | `tenants.stripe_customer_id`, subscriptions, invoices, stripe_events, the SECURITY DEFINER functions; resets every `tenants.plan` to `free` |
| `005_collab_notes.sql` | `bookings.version`, `booking_note_docs` (+RLS) |
| `006_tenant_settings.sql` | `tenants.settings_version`, `settings_updated_at`, `settings_updated_by_name`, settings-is-object CHECK |

Column additions use constant defaults (metadata-only in PostgreSQL 11+). ⚠️ UNSURE: a formal zero-downtime (expand/contract) procedure is **not written** (see section 15).

---

## 8. Backend

### 8.1 Middleware order (`app.js`) ✅

1. Request id + log line (`METHOD url status ms [idprefix]`); sets `X-Request-Id`.
2. `helmet()`.
3. `cors({ origin: CLIENT_ORIGIN, credentials: true, allowedHeaders: [Content-Type, Idempotency-Key, Stripe-Signature], exposedHeaders: [Idempotent-Replayed, X-Request-Id] })`.
4. **`POST /api/webhooks/stripe`** with `express.raw` (must be before JSON parsing so the signature covers raw bytes).
5. `express.json({ limit: '100kb' })`, `cookieParser()`.
6. Routes, then `notFound`, then `errorHandler`.

Route-level: `requireAuth` (verifies the `slotwise_session` cookie; `req.auth = {userId, tenantId, role}`), role guards (`only(...)`, `ownerOnly`, `ownerOrAdmin`, `adminsOnly`), `validate(schema, 'body'|'query')`, rate limiter on auth routes (60 requests / 15 minutes / IP, in-memory store), and `asyncRouter()` (wraps handlers so async errors reach the error handler; Express 4 does not do this).

### 8.2 Error envelope (every error) ✅

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "path": "message" }, "requestId": "…" } }
```
Codes: `BAD_REQUEST`, `UNAUTHENTICATED`, `INVALID_CREDENTIALS`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `EDIT_CONFLICT`, `VALIDATION_ERROR`, `IDEMPOTENCY_KEY_REQUIRED/INVALID/REUSED`, `INVALID_TOKEN`, `INVALID_SIGNATURE`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `CARD_ERROR` (402), `ALREADY_SUBSCRIBED`, `NO_SUBSCRIPTION`, `NO_CUSTOMER`, `BILLING_NOT_CONFIGURED`, `BILLING_NOT_SET_UP` (503), `BILLING_REQUEST_REJECTED` (400), `UPSTREAM_ERROR` (502), `WEBHOOK_PROCESSING_FAILED` (500), `INTERNAL_ERROR`. Postgres `23505` maps to 409, `23514` to 422. Stripe SDK errors are translated (`fromStripeError`). `validate` reports unknown keys as `"Unknown field"` with the full dotted path.

### 8.3 Authentication

Session = JWT `{sub: userId, tid: tenantId, role}` in an **httpOnly, SameSite=Lax** cookie `slotwise_session` (`secure` only when `NODE_ENV=production`), lifetime from `JWT_EXPIRES_IN` (cookie `maxAge` fixed at 7 days ⚠️ UNSURE: not derived from the env value). Passwords: bcrypt (cost 10). Login returns one generic error for every failure and compares against a dummy hash for unknown users (timing).

### 8.4 Endpoint reference ✅

All paths are under `/api`. "Auth" means a valid session cookie.

| Method | Path | Access | Body / query → result |
|---|---|---|---|
| GET | `/health` | public | `{status:'ok', redis:'up'|'down'|'disabled'}`; `503 {status:'database unreachable'}` |
| POST | `/auth/onboard` | public, limited | `{orgName, slug, name, email, password}` → creates tenant + 3 roles + owner in one transaction, sets cookie, `201 {user, tenant}`. Slug reserved words rejected |
| POST | `/auth/register` | public, limited | `{slug, name, email, password}` → role `member`, sets cookie, 201 |
| POST | `/auth/login` | public, limited | `{slug, email, password}` → `{user, tenant}` + cookie |
| POST | `/auth/logout` | any | clears cookie, 204 |
| GET | `/auth/me` | auth | `{user:{id,name,email,role}, tenant:{id,name,slug,plan,timezone,subscriptionStatus,cancelAtPeriodEnd,currentPeriodEnd}}` |
| POST | `/auth/forgot-password` | public, limited | `{slug,email}` → always the same 200; creates a token and **logs the reset link to the server console** (no email is sent) |
| POST | `/auth/reset-password` | public, limited | `{slug, token, password}` → single-use, 1 hour |
| GET | `/tenants/slug-available/:slug` | public | `{available, reason?}` |
| GET | `/tenants/resolve/:slug` | public | `{name, slug}` or 404 |
| GET | `/bookings` | auth | query `from`,`to` (ISO; overlap window), `status`, `q` (title/client name/email, ILIKE), `page`, `limit` (≤200, default 20), `order` → `{data[], meta:{total,page,limit,totalPages}}` |
| POST | `/bookings` | auth + header `Idempotency-Key` (8 to 200 chars) | body below → 201 booking; replays return the stored response with `Idempotent-Replayed: true` |
| GET | `/bookings/:id` | auth | booking incl. `createdBy:{id,name}` and `version`; non-UUID or other tenant → 404 |
| PATCH | `/bookings/:id` | auth; creator or owner/admin | partial update; optional `expectedVersion`; 409 `EDIT_CONFLICT` if stale; bumps `version`; `notes` here is mirrored into the live Yjs room |
| DELETE | `/bookings/:id` | auth; creator or owner/admin | 204; disconnects live editors with WebSocket close code 4404 |
| GET | `/billing/plans` | auth | plan catalogue |
| GET | `/billing` | owner/admin | `{configured, webhooksConfigured, canManage, plan, hasCustomer, subscription}` |
| GET | `/billing/invoices` | owner/admin | `{data[]}` (≤100, default 24; no drafts) |
| POST | `/billing/checkout` | owner | `{plan: pro|enterprise, interval: month|year}` → `201 {url}` (hosted Checkout) |
| POST | `/billing/change-plan` | owner | `{plan: free|pro|enterprise, interval?}` → summary |
| POST | `/billing/resume` | owner | undo a scheduled cancellation → summary |
| POST | `/billing/portal` | owner | `201 {url}` |
| POST | `/billing/sync` | owner/admin | pull subscription + invoices from Stripe → summary |
| POST | `/webhooks/stripe` | Stripe signature | `{received:true, outcome}`; outcomes: `processed`, `duplicate`, `ignored`, `ignored_unknown_customer` |
| GET | `/settings` | auth (any role) | `{settings, cache:{source,hit,cachedAt,ttlSeconds}}`; header `X-Cache` |
| PATCH | `/settings` | owner/admin | `{expectedVersion?, general?:{name?,timezone?}, booking?:{…}}` → `{settings, cache:{refreshed,invalidationQueued,redis}}` |
| GET | `/settings/cache` | owner/admin | inspector (Redis status, entry version/TTL, metrics, pending invalidations) |
| DELETE | `/settings/cache` | owner/admin | `{purged, redis, queued}` |
| WS | `/ws/notes/:bookingId` | session cookie | see section 10 |

**Booking body (strict; unknown fields rejected):** `title` 2 to 120, `clientName` 2 to 120, `clientEmail` optional/nullable (lowercased, ≤254; empty string becomes null), `startsAt`/`endsAt` ISO 8601 **with offset**, `endsAt > startsAt`, duration ≤ 24 h, `status` default `confirmed`, `notes` ≤ 2000 default `''`. Create and reschedule also enforce the tenant's cached booking window (`minNoticeHours`, `maxDaysAhead`) with a 422 on `startsAt`.

**Role rules:** `owner`/`admin` can edit or delete any booking; `member` only bookings they created (403 otherwise). **Everyone in the tenant can edit notes** through the WebSocket. Billing mutations: owner only; reads: owner/admin; members get 403. Settings: all can read, owner/admin write.

### 8.5 Idempotency (`lib/idempotency.js`) ✅

Within one transaction: delete keys older than 24 h; `INSERT ... ON CONFLICT DO NOTHING` the key (with a SHA-256 of `{method, path, normalized body}`); if it already exists: same hash and user means replay the stored response, otherwise 422 `IDEMPOTENCY_KEY_REUSED`; otherwise run the handler and store `{status, body}`. A failed handler rolls back the key too, so retrying after a fix works. Concurrent duplicates wait on the unique index, then replay. The booking-window rule check runs **inside** the handler so a replay is not re-judged.

---

## 9. Stripe

### Design (✅ code, ⚠️ real API never exercised by the assistant)

- Hosted **Checkout** (card data never touches the server), customer **Billing Portal**, subscriptions with **monthly and yearly** prices for Pro and Enterprise. Free needs no Stripe object.
- Plan catalogue lives in `server/src/billing/plans.js`: Free $0; Pro $29 / $290; Enterprise $99 / $990 (cents: 2900/29000, 9900/99000). Plan limits shown on the pricing cards are **descriptive only**.
- Prices are found by **lookup key** `slotwise_<plan>_<interval>` (e.g. `slotwise_pro_month`); no price ids are stored in config. `npm run stripe:setup` creates products, prices and a portal configuration idempotently and prints `STRIPE_PORTAL_CONFIGURATION_ID`.
- A **Stripe customer** is created lazily at first checkout (idempotency key `slotwise-customer-<tenantId>`), stored in `tenants.stripe_customer_id`. The client's `Idempotency-Key` is forwarded to Stripe (prefixed with the tenant id).
- **Change plan:** paid to paid or interval change is immediate with proration (`create_prorations`); to Free = `cancel_at_period_end: true`; `resume` clears it. The response of the Stripe update is written to the database immediately (UI correct before any webhook).
- **Tenant plan is derived:** statuses `active`, `trialing`, `past_due` keep the paid plan (grace period); anything else means `free`. A late event about an old ended subscription does not overwrite a live one.
- **Sync** (`POST /billing/sync`) pulls state from Stripe; the UI calls it automatically if a webhook has not arrived about 6 s after checkout, and after returning from the portal.

### Webhooks (`routes/webhooks.js`, `billing/webhooks.js`) ✅

1. Raw body, `Stripe.webhooks.constructEvent` with `STRIPE_WEBHOOK_SECRET`; failure is `400 INVALID_SIGNATURE`; no secret is `503`.
2. Handled types: `customer.subscription.created|updated|deleted|paused|resumed`; `invoice.created|finalized|updated|paid|payment_succeeded|payment_failed|voided|marked_uncollectible`; `checkout.session.completed|async_payment_succeeded`. Anything else returns 200 `ignored` without touching the database.
3. One transaction: `stripe_event_begin` (row lock; duplicate returns early) then resolve tenant from the Stripe **customer id** via `tenant_id_for_stripe_customer` (unknown customers are acknowledged and ignored), `setTenant()` for RLS, then **re-fetch the object from Stripe** (events are only triggers; 404 falls back to the payload), upsert subscription or invoice, `stripe_event_done`.
4. Failure rolls back, records `failed` + attempts via `stripe_event_failed` (separate transaction), and answers **500** so Stripe redelivers. Transient errors (deadlock, connection reset, Stripe 5xx/rate limit) are retried in-process (2 retries, exponential backoff with jitter).
5. Outbound Stripe calls use `maxNetworkRetries: 2`.

### Environment specifics

- The user's CLI sandbox key looked like `rkcs_test_…` (a **restricted** key). The env validation was widened to accept it. ⚠️ UNSURE: whether that key has permission for everything `stripe:setup` and checkout need (products, prices, billing portal configurations, checkout sessions, subscriptions). The user never reported the result of `npm run stripe:setup`.
- `stripe listen` in CLI 1.56.0 requires `--all-snapshot` (or `--events`); the CLI reported API version `2026-11-18.endive` for the account, while the SDK is pinned to `2025-02-24.acacia`. Re-fetching objects is meant to make this harmless. ⚠️ UNSURE: not verified with real events.
- The sandbox expires after 7 days; a new one means new customer ids, so run `npm run seed:reset` (stale `stripe_customer_id`s would error).
- Never put real keys in files that are committed; `.env` is git-ignored. A sandbox key was pasted into the chat once (since expired).

---

## 10. Real-time notes (WebSocket)

### Server (`realtime/server.js`, `realtime/rooms.js`) ✅

- Endpoint `GET /ws/notes/:bookingId` (UUID path). Attached to the HTTP server with `ws` in `noServer` mode (`attachRealtime(server)` from `index.js`); `maxPayload` 256 KB.
- **Upgrade checks:** `Origin` allowed (exactly the `CLIENT_ORIGIN`'s protocol+port, with the same host or a subdomain; in non-production any host on that port) else **403**; valid session cookie and an **active user** else **401**; at most 10 sockets per user else **429**; path must match else 404. Booking existence/tenant is checked after the upgrade by loading the room under RLS: failure closes the socket with code **4404** (`y-websocket` v3 treats 4400–4499 as "do not retry"); other open errors close with 4500.
- **Protocol:** `y-websocket` messages: type `0` sync, `1` awareness; plus custom type **`5` = saved**, carrying the state vector that is now stored in PostgreSQL.
- **Rooms** (`Map` per process): key `tenantId:bookingId`; each has a `Y.Doc` (text name `notes`) and an `Awareness`. First joiner loads `booking_note_docs.state`, or **seeds** the doc from `bookings.notes` using a fixed client id (`1`) so seeding twice is idempotent, and persists that seed immediately.
- **Saving:** debounce 800 ms, max wait 4 s; one transaction upserts `booking_note_docs` and sets `bookings.notes` (plain text); saves are serialized per room; then the server broadcasts `saved`. Last disconnect triggers a final save and frees the room (idle rooms are dropped after 15 s).
- **Server-side cap:** text longer than 2000 chars is truncated by a CRDT delete so everyone converges.
- **Presence:** the server **overwrites the `user` field** of every awareness state with the identity proven by the session (`{id, name, color}`); clients' own claims are ignored. Colour = hash of the user id into an 8-colour palette (the client has the same function in `lib/colors.js`).
- Heartbeat: ping every 30 s, terminate sockets that missed a pong.
- Booking **delete** calls `dropRoom()` (close code 4404). **REST `PATCH notes`** calls `replaceNotes()`.
- Graceful shutdown saves every dirty room.

### Client (`lib/useCollabNotes.js`, `components/CollaborativeNotes.jsx`, `lib/ytextBinding.js`)

- `WebsocketProvider` (`y-websocket`) to `ws(s)://<page host>/ws/notes/<bookingId>`; Vite proxies `/ws` with `ws: true`. Auto-reconnect with backoff (max 5 s). A custom handler on message type 5 emits a `saved` event.
- **Dirty / saved tracking:** a local edit sets `dirty`; when `saved` arrives, compare the saved state vector's clock for **my** client id with my latest local clock; if saved is not older, `dirty` clears. Status label: *Connecting…* / *Saving…* / *All changes saved* / *Offline* / *Offline: changes pending* / *Unavailable*.
- **Textarea binding:** uncontrolled `<textarea>`; each change is diffed against the Y.Text (common prefix/suffix) and applied as one delete + insert with a `LOCAL` origin; remote changes update the box and the caret is moved with `transformIndex`.
- **Typing indicator:** awareness field `typing` turns on at each edit and off after 1.5 s.
- **Offline/reconnect:** panel banner with **Retry now**; global `ConnectionBanner` on `online/offline` events; after 3 failed (re)connects the client calls `GET /bookings/:id` to find out why (401 triggers the global sign-out event; 404 marks the room terminal). `beforeunload` warning and a `window.confirm` on closing the dialog while unsynced.

---

## 11. Redis cache and settings

### Settings model (`settings/`) ✅

- `general`: `name` (2 to 80), `timezone` (valid IANA). Stored in `tenants.name` / `tenants.timezone`.
- `booking` (stored in `tenants.settings.booking`): `defaultDurationMinutes` 5 to 480 (default 60), `minNoticeHours` 0 to 720 (default 0), `maxDaysAhead` 1 to 730 (default 365), `businessHours.start/end` `HH:MM`, end after start (default 09:00 to 17:00). Invalid stored data falls back to defaults.
- Effective shape: `{version, general, booking, updatedAt, updatedBy}`. `PATCH` is strict, merges with current, validates the merged result, locks the row `FOR UPDATE`, checks `expectedVersion` (409 `EDIT_CONFLICT`), bumps `settings_version`.
- **Used for real:** booking create and reschedule call `checkBookingWindow` with the cached settings; the new-booking form takes default start/length from them. ⚠️ UNSURE/🐞: `timezone` is stored but **not used** to display times anywhere (the UI uses the browser's zone).

### Cache (`cache/`) ✅

- `redis.js` manager: `enableOfflineQueue:false`, `maxRetriesPerRequest:1`, `commandTimeout:150 ms`, `connectTimeout:1000`, retry strategy up to 2 s forever, **circuit breaker** (3 consecutive failures opens it for 5 s), `run(fn)` throws `CacheUnavailable` for any problem, "on ready" hooks run before use resumes, logs only on state changes, `status()` is `up|down|disabled`, `simulateOutage()` for tests.
- `settingsCache.js`: key `slotwise:v1:tenant:<tenantId>:settings`; value `{version, cachedAt, settings}`. Read = cache-aside with **single-flight** and a double-check inside the flight; fill uses an atomic Lua `setIfNewer` (version guard); TTL = `SETTINGS_CACHE_TTL_SECONDS` ±10 % jitter. Write = DB commit first, then write-through; if Redis is unreachable the key goes into an in-memory **pending invalidation** set, flushed by the on-ready hook (before Redis is used again) or opportunistically on the next read. Corrupt values are dropped and counted. Metrics are **per process**.
- `X-Cache` header: `HIT`, `MISS`, `BYPASS` (Redis down), `DISABLED`, and on PATCH `REFRESHED` / `INVALIDATE-QUEUED`.
- `/api/health` stays 200 when Redis is down.

### Frontend degradation (✅ tested with mocks)

Amber banner when `source === 'database-fallback'`; `SettingsContext` keeps the last settings in `localStorage` (`slotwise:settings:<tenantId>`) and shows them flagged *stale* if the API itself is unreachable; the cache inspector failing shows *Status unavailable* and never breaks the form.

---

## 12. Frontend

Vite + React Router. Tailwind tokens: `harbor` (dark teal), `mist`, `ink`, `line`, `signal` (amber), `danger`; font Bricolage Grotesque via Google Fonts. Requests go to relative `/api/...` (proxied in dev).

### 12.1 Routes (`App.jsx`) ✅

| Path | Guard | Page |
|---|---|---|
| `/` | | redirect to `/login` |
| `/login`, `/register`, `/onboarding` | `GuestOnly` (redirect to `/app` when signed in) | Login, Register, Onboarding |
| `/forgot-password`, `/reset-password` | none | ForgotPassword, ResetPassword (`?org=&token=`) |
| `/app` | `Protected` (session required) | `AppLayout` shell; index redirects to `calendar` |
| `/app/calendar`, `/app/bookings` | any signed-in role | CalendarPage, BookingsListPage |
| `/app/billing`, `/app/billing/plans`, `/app/settings` | `RoleGate` owner/admin (others redirected to calendar) | BillingPage, PlansPage, SettingsPage |
| `*` | | redirect to `/login` |

Detail dialog is URL-driven: `?booking=<id>`. Create/edit dialogs are local state in `AppLayout`.

### 12.2 Pages and the API calls they make

| Page | What it does | API calls |
|---|---|---|
| **Login** | Organization address (prefilled from subdomain via `OrgField`), email, password with show/hide; one generic error for failures | `POST /auth/login` |
| **Register** | Join an existing organization as `member`; confirm password | `POST /auth/register` |
| **Onboarding** | Two steps: org name + auto-suggested slug with debounced (350 ms) availability check; owner account | `GET /tenants/slug-available/:slug`, `POST /auth/onboard` |
| **ForgotPassword** | Always shows the same success text | `POST /auth/forgot-password` |
| **ResetPassword** | New password; missing token shows an explanation | `POST /auth/reset-password` |
| **CalendarPage** | Month grid (Monday first), status-coloured chips (dots on phones), day agenda below, "Add booking" for the selected day | `GET /bookings?from&to&limit=200` (refetched when the bookings version changes) |
| **BookingsListPage** | Search (300 ms debounce), range (upcoming/past/all), status filter, 10 per page, skeleton/empty/error states | `GET /bookings?q&status&page&limit=10&from|to&order` |
| **BillingPage** | Current plan card with status pill, renewal/end date, invoice history (table on desktop, cards on phones), manual refresh; handles `?checkout=success` (polls every 2 s for up to 40 s, calls sync after 6 s, toasts "You're on X") and `?portal=return` (sync); toasts when the plan changes underneath; payment-failed alert | `GET /billing`, `GET /billing/invoices` (every 15 s while visible), `POST /billing/sync`, `/billing/resume`, `/billing/portal` |
| **PlansPage** | Monthly/Yearly toggle, three cards; button logic (Upgrade → Checkout redirect, change-plan with confirmation dialog explaining proration, "Downgrade to Free" = cancel at period end); disabled with an explanation for non-owners or when Stripe is not configured; `?checkout=cancelled` toast | `GET /billing/plans`, `GET /billing`, `POST /billing/checkout`, `POST /billing/change-plan` |
| **SettingsPage** | Form (name, time zone, default length, notice, days ahead, opens/closes) with live validation, save states, sticky Save/Discard bar, version-conflict flow ("Load the latest settings"), follows external changes if the form is clean, `beforeunload` guard; side **CachePanel** | `GET /settings` (via context, every 30 s), `PATCH /settings`, `GET /settings/cache` (every 10 s), `DELETE /settings/cache` |

### 12.3 Components

| Component | Role |
|---|---|
| `AppLayout` | Shell: desktop sidebar (org name, plan badge, New booking, nav, user/sign out) and mobile top bar + bottom tabs; nav items Calendar, Bookings (+ Billing, Settings for owner/admin); renders `ConnectionBanner`, past-due and cancel-scheduled banners; provides `BookingsContext` and `SettingsProvider`; refreshes the session every 30 s; hosts the detail and form dialogs |
| `AuthLayout` (+ `Brand`) | Split-screen auth layout with a decorative week grid |
| `Field` | Label + input/select/textarea (`as`), error/hint, password toggle, prefix/suffix |
| `Alert`, `States` (`ErrorState`, `EmptyState`, `ListSkeleton`), `StatusPill` (also exports style maps), `BookingRow` | Small UI pieces |
| `Modal` | Native `<dialog>`; bottom sheet on phones; optional `canClose` veto for Esc, backdrop and the X |
| `BookingFormModal` | Create/edit form; one Idempotency-Key per submission (reused for retries, regenerated if the payload changes); retry notice; maps server field names; edit sends `expectedVersion` and no notes; `EDIT_CONFLICT` shows a toast and calls `onConflict`; defaults from settings |
| `BookingDetailModal` | Fetches one booking, shows details + `CollaborativeNotes`, edit/delete (delete confirms inline; a 404 on retry counts as success); edit/close guarded while notes are unsynced |
| `CollaborativeNotes`, `PresenceAvatars` | Live notes panel and avatars (max 4 + overflow; you first; ring when typing) |
| `ConnectionBanner` | Global offline strip (`online`/`offline` events) |
| `BillingBits` | `Pill`, `subscriptionPill`, `INVOICE_STATUS`, `planLabel`, `shortDate` |
| `SaveIndicator`, `CachePanel` | Settings save state and cache status (source badge, Redis pill, entry version + live countdown, counters, purge button) |
| `OrgField` | Organization address field with subdomain prefill |

### 12.4 Library modules (`src/lib`)

| Module | Role |
|---|---|
| `api.js` | `request()` wrapper: cookie credentials, standard error parsing into `ApiError {status, code, fields, requestId, isTransient}`; **retries** (4 attempts, 0.4 s doubling to 3 s plus jitter) network errors and 429/502/503/504, only for GET/PATCH/DELETE or POST **with** an Idempotency-Key, never for `BILLING_NOT_*`; a 401 outside `/auth/*` dispatches `auth:expired`; `describeError()` for toasts; the `api` object (all calls above); `slugFromHostname()` |
| `AuthContext` | `session`, `setSession`, `loading`, `signOut`, `refresh`; listens for `auth:expired` |
| `BookingsContext` | `{version, refresh, openDetail, openCreate}` provided by `AppLayout` |
| `SettingsContext` | settings + cache info + stale flag + local fallback + 30 s poll |
| `toast.jsx` | `ToastProvider`/`useToast` (`success`, `info`, `fromError` with Retry) |
| `useApi.js` | `useApi(loader, deps)` and `useDebounced` |
| `useBilling.js` | billing summary + invoices, 15 s visible polling |
| `useCacheStatus.js` | inspector polling (10 s) and `useCountdown` |
| `useCollabNotes.js` | Yjs doc + provider + presence + dirty/saved logic (provider injectable for tests) |
| `useForm.js` | Zod-driven form: touched/server errors, `bind`, `handleSubmit`, `reset` |
| `useOnline.js` | browser online state |
| `validation.js`, `settingsSchema.js` | Client Zod schemas mirroring the server (booking form, auth, settings) |
| `ytextBinding.js`, `colors.js`, `dates.js`, `money.js` | helpers |

### 12.5 Frontend rules worth knowing

- Times display in the **browser's local zone**; the API uses UTC ISO strings.
- The booking form is **same-day only** (start/end times on one date).
- Zod caveat (fixed once, easy to reintroduce): do not use `.pipe`/`.transform` on form fields if an object-level `superRefine` must still report; Zod skips it and hides an error.

---

## 13. Tests

| Suite | Command | Checks | Covers |
|---|---|---|---|
| Isolation | `npm run test:isolation` | 9 | runtime role is not superuser/BYPASSRLS; no context returns zero rows in every table; cross-tenant read/insert/update/delete blocked; composite FK blocks cross-tenant refs; context does not leak between pooled connections; `stripe_events` unreadable by `app_user` |
| Bookings API | `npm run test:api` (API running) | 13 | error shape, idempotency (replay, reuse, 8 concurrent), validation, tenant 404s, RBAC, PATCH idempotence, list filters, delete |
| Billing | `npm run test:billing` | 27 | signature rejection/tampering, duplicates, 6 parallel deliveries, out-of-order, failure then redelivery, transient retry, permissions, checkout, change plan/resume, portal, sync, isolation. Uses a **fake Stripe client** and Stripe's **real** signing code |
| Real-time | `npm run test:realtime` | 15 | origin/auth/tenant rules, seeding, broadcast, simultaneous edits, spoof-proof presence, typing, saved confirmation, persistence, offline merge, auto-reconnect, size cap, REST↔live sync, optimistic locking, delete handling. Real `ws` clients |
| Cache | `npm run test:cache` | 18 | coherency invariant, write-through, version guard, invalidation, corrupt entries, single-flight, concurrent admins, tenant isolation, TTL + jitter, booking rules from cached settings (+ idempotent replay), simulated and **real** outage/recovery (spawns `redis-server` if present), circuit breaker, never-reachable Redis, disabled mode |
| Client | `npm test` in `client` | 41 (7 files) | `ytextBinding` unit tests; two-user notes UI with an in-memory hub; version-conflict form; provider wiring; billing UI (webhook arrival after checkout, payment-failed banner, role gating, upgrade, checkout start); settings page (all save and cache states); real-API login/calendar/create flow |

Client test notes: `tests/setup.js` replaces `WebSocket` with a never-connecting mock, enables `<dialog>` in jsdom, and routes `fetch('/api…')` to `http://localhost:4000` for real-API tests. Mock-API tests disable the network in `afterEach` (a stray late request once hit the real API, got a 401, and fired the app's sign-out event into the next test).

---

## 14. History, week by week

**Week 1: foundation.** Express + Vite/React, Zod env validation, Docker Compose, schema (tenants, roles, users, bookings, reset tokens), RLS with a separate runtime role, migration runner, seed, auth UI (onboarding, login, register, reset), `verify-isolation.js`. Key decisions: shared-schema tenancy with RLS; `SECURITY DEFINER` `resolve_tenant` for pre-login lookups; httpOnly cookie JWT; composite foreign keys.

**Week 2: bookings.** Idempotent create (key stored in the same transaction), strict Zod schemas, standard error envelope with request ids, list/get/patch/delete, RBAC, Postman collection, calendar and list UI, create/edit/delete dialogs, toasts, retry-with-backoff client. Bug found by tests: an `asyncRouter` helper was needed because Express 4 does not forward async errors.

**Week 3: Stripe.** Hosted Checkout, portal, change plan, webhooks with raw-body signature verification, `stripe_events` locking, re-fetch pattern, sync fallback, pricing/billing UI with post-checkout polling, payment-failed banner. Decisions: SDK pinned to an old version whose API shape was known; Pakistan workaround via CLI sandbox; `rkcs_` keys accepted.

**Week 4: real-time.** WebSocket server with Yjs sync + awareness, server-stamped identities, saved-state protocol, optimistic locking (`version`/`expectedVersion`), offline/reconnect UX, tests with real sockets. A test-helper bug (a probe waiting forever on an accepted connection) and a UI-test mistake (non-simultaneous "concurrent" edits) were fixed.

**Week 5: Redis settings cache.** Migration 006, settings schema/store/rules, Redis manager (fail-fast, breaker, reconnect), settings cache (cache-aside, single-flight with double-check, version-guarded Lua write-through, queued invalidation, TTL jitter), settings routes and inspector, booking-window enforcement, settings page with save states and cache panel, local fallback copy, tests. Bugs found by the tests and fixed: a single-flight race (two DB loads for 25 concurrent reads), nested unknown-field paths in `validate`, and a Zod transform hiding the cross-field error. A sandbox reset wiped the first Week 5 build mid-session; it was rebuilt from the Week 4 zip and re-verified.

Process history worth knowing: the user needed help creating `.env`, creating the database, copying files over her folder, and Git (`git reset origin/main` to attach to the Week 1 history). Drafts of professional messages to Parallax mentors/support were also written. A message wrongly called Week 4 the "final week"; the user later learned Weeks 5 and 6 exist.

---

## 15. Plans: Week 6 and remaining work

### Week 5 requirements (done) ✅

Redis via Docker, tenant-settings cache, invalidation strategies, coherency tests, admin settings page, save-state and cache-status indicators, graceful degradation on backend and frontend.

### Week 6: ⚠️ UNKNOWN

The task text has **not been shared**. Do not guess it. Ask the user to paste it. Likely candidates from the overall brief (guess, not information): zero-downtime migrations, one-command Docker Compose, cloud deployment, final README/ERD polish.

### Remaining from the overall brief

- Zero-downtime migration procedure (expand/contract) documented and demonstrated.
- Docker Compose verified end to end on a machine where Docker works.
- Cloud deployment of the full stack.
- (Done: Redis cache for tenant config, Stripe, CRDT notes, idempotency, RLS.)

### Mentor-suggested work (details in `docs/FEEDBACK_AND_ROADMAP.md`)

B1 close the REST-vs-CRDT notes race; B2 GitHub Actions CI (starter YAML included, untested); B3 Pino structured logging; B4 `/health` vs `/ready`; B5 Redis-backed rate limiting that fails open; B6 Redis Pub/Sub for multi-instance WebSockets; B7 real deployment. Own list: Playwright end-to-end tests, ESLint/Prettier, real email for password reset, plan-limit enforcement, `npm audit` triage, IndexedDB for offline notes.

### The user's own next steps

Submit Week 5, complete and submit Week 6, then apply via Careers or send repo + CV to Parallax Support. Resume the paused teaching track (Lesson 2: PostgreSQL install and the two-database-users question) when time allows.

---

## 16. Known bugs and limitations

| # | Item | Severity | Notes |
|---|---|---|---|
| 1 | 🐞 **REST `PATCH notes` vs live Yjs room**: three gaps (a room save can briefly overwrite the REST edit; a room loading at that moment can resurrect old text; replace discards very recent typing) | medium | Partly mitigated by `replaceNotes()`; proposed fix in the roadmap doc (route through one function with a per-booking lock and a minimal diff) |
| 2 | 🐞 Rooms, saved-state tracking and cache metrics are **per process**; multiple API instances would split rooms and counters | high for scaling | Design in roadmap section 6 |
| 3 | 🐞 Presence spoofing is blocked, but ⚠️ UNSURE: a malicious client might claim awareness client ids that belong to *other* users and take over their presence slot (shown with the attacker's identity). Not tested | low | Check `applyAwarenessUpdate` handling of foreign client ids |
| 4 | 🐞 `tenants.timezone` is stored and editable but **not used** for display or validation | low | UI uses browser time |
| 5 | 🐞 Password-reset "email" only prints the link in the server log | medium | no mail provider |
| 6 | 🐞 Plan limits on pricing cards (seats, bookings/month) are **not enforced** | low | |
| 7 | 🐞 If Redis is down at write time *and* the API restarts before Redis returns, the queued invalidation is lost; stale settings live up to one TTL (about 5 min) | low | documented |
| 8 | 🐞 A WebSocket stays open after the session cookie expires | low | |
| 9 | 🐞 JWT lifetime comes from `JWT_EXPIRES_IN`, but the cookie `maxAge` is a fixed 7 days | low | ⚠️ UNSURE whether anyone changes `JWT_EXPIRES_IN` |
| 10 | 🐞 Auth rate limiter uses the default in-memory store and covers only auth routes | medium | |
| 11 | 🐞 `seed.js` still has unused `plan:` properties on the org objects (the INSERT ignores them) | cosmetic | |
| 12 | 🐞 Offline notes edits live in memory only; closing the tab loses them (guarded by warnings) | low | IndexedDB idea |
| 13 | 🐞 Booking form is same-day only; overlapping bookings are not prevented (not a requirement) | low | |
| 14 | 🐞 No CI, no ESLint/Prettier, no browser E2E tests | process | |
| 15 | 🐞 `npm audit` reported moderate/high/critical findings in dev tooling on the user's machine (client: "9 vulnerabilities"). Details not examined | unknown | never `npm audit fix --force` blindly |
| 16 | 🐞 Tests use fixed 2027 dates and rely on seeded Brightside allowing 180 days ahead; fine from about October 2026 onward, but would fail if the seeded `maxDaysAhead` were lowered | low | |
| 17 | 🐞 Timing-based tests (TTL expiry sleeps 3.4 s, real-time debounce waits) could flake on a very slow machine | low | ⚠️ UNSURE: never observed flaking except the cases fixed |
| 18 | 🐞 Windows `LF will be replaced by CRLF` Git warnings are expected and harmless; no `.gitattributes` exists | cosmetic | |

---

## 17. Unverified assumptions (consolidated)

1. **Docker Compose** has never been run by anyone (assistant sandbox has no Docker; the user's Docker failed). Volumes mounts, the `redis` service, `command: sh -c "npm run setup && npm run dev"`, Vite polling and the WebSocket proxy inside containers are untested.
2. **Real Stripe**: no call to `api.stripe.com` was ever made from the sandbox (network not allowed). Everything is tested against a fake client with real signature code. Untested: `stripe:setup` against a real account, restricted `rkcs_` key permissions, Checkout, portal configuration creation, real webhook payload shapes under API `2026-11-18.endive`.
3. **No real browser** was used by the assistant; the UI was verified in jsdom and by the user opening the login page and signing in. Visual layout, mobile responsiveness, the native `<dialog>` behaviour and the real WebSocket path in a browser are unconfirmed beyond that. (Through Vite's proxy, a Node WebSocket client did connect and receive the first Yjs message: ✅ verified in Week 4.)
4. **Whether Weeks 3, 4 and 5 were pushed**, and whether the user's local folder matches the zips exactly (she may have extra or missing files, e.g. leftover `venv` folders).
5. The user's **Node version**, whether her Redis exists (Memurai/WSL/Docker), and whether she completed `stripe:setup`.
6. **Week 6** content and dates.
7. Parallax's exact **grading rubric**; only the task text for each week was seen.
8. Behaviour under **PostgreSQL versions other than 16** and under real production proxies (Nginx must forward `Upgrade`/`Connection` for `/ws/`).
9. Exact compatibility of `ioredis` 5.11 with **Memurai** on Windows.
10. Performance and scale characteristics: never load-tested.

---

## 18. Gotchas for the next assistant

**About the user and the work**

- Always provide **zip + commands** unless told otherwise; she copies the folder over hers. Keep the README current (a hard requirement). Do not delete features to simplify.
- Do **not** claim something works unless it was run. The prior assistant ran every suite before delivering; keep doing that, and say plainly what could not be tested.
- She is graded partly on honesty and clarity of the README, and wants to be hired: favour accuracy over polish and document limitations.
- When she pastes errors, ask for the exact output; typical issues were missing `.env`, Postgres not running, wrong org address in the login form (autofill put `333` there), the API not running (proxy `ECONNREFUSED`), forgotten `npm install`.
- Never put real secrets in files or messages; remind her `.env` must never be committed.

**About the build sandbox (what the previous assistant used)**

- The container is **reset without warning** (between turns, sometimes mid-turn). Work from the latest zip in `/mnt/user-data/outputs/` and rebuild; the uploaded zips are the only durable record. Always re-check the working tree before assuming files exist.
- **Background services die between commands**: start PostgreSQL (`service postgresql start`) and Redis (`redis-server --daemonize yes`) inside the same command that needs them, and start the API with `setsid nohup node src/index.js &`.
- `pkill -f "pattern"` and `ps | grep` can **match and kill the calling shell** (the pattern appears in its own command line). Use `pkill -x node` or `fuser`.
- `/bin/sh` does not expand `{a,b}`; use `bash -c` or loops (this created the stray `{server` folder once).
- `npm`, PyPI and apt are reachable; Stripe, GitHub and other hosts are not.
- Tests must be run after every material change; the full sequence is in section 13.

**About the code**

- Never bypass `withTenant()`: every tenant query must run inside it. New tenant tables need `tenant_id`, a composite FK where they reference tenant data, an RLS policy, grants, and an entry in `verify-isolation.js`.
- New globally-scoped tables (like `stripe_events`) must be **inaccessible to `app_user`** and reached through narrow `SECURITY DEFINER` functions.
- Any new mutation that can be retried needs an idempotency story.
- Anything that touches Redis must go through `redis.run()`/`settingsCache` and handle `CacheUnavailable`.
- Keep the Zod schemas on server and client in sync by hand (`server/src/settings/schema.js` ↔ `client/src/lib/settingsSchema.js`, bookings and auth likewise).
- Pinned dependencies (`stripe`, `ioredis`, `yjs` family) are pinned on purpose; upgrade deliberately with tests.
