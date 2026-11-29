# Slotwise — Multi-Tenant SaaS Booking Platform

A multi-tenant booking platform where every organization gets its own private calendar, enforced **by the database itself** with PostgreSQL Row-Level Security.

> **Status: Week 2 of the internship track — Booking APIs & Calendar UI ✅** (Week 1: Architecture & Multi-Tenant Schema ✅)

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS 3, React Router, Zod |
| Backend | Node.js 20, Express 4, Zod, JWT (httpOnly cookie), bcrypt |
| Database | PostgreSQL 16 with Row-Level Security |
| Infrastructure | Docker Compose |

---

## Table of contents
1. [Week 1 deliverables](#week-1-deliverables)
   - [Week 2 deliverables](#week-2-deliverables)
2. [Quick start (Docker, one command)](#quick-start-docker-one-command)
3. [Running without Docker (installing PostgreSQL)](#running-without-docker)
4. [Architecture & tenant isolation](#architecture--tenant-isolation)
5. [ERD](#erd)
6. [Verifying isolation](#verifying-isolation)
7. [Authentication UI](#authentication-ui)
8. [Booking APIs (Week 2)](#booking-apis-week-2): [idempotency](#idempotency-how-retries-never-double-book) · [error schema](#error-response-schema) · [reference](#api-reference) · [Postman](#postman--insomnia-collection)
9. [Booking calendar UI (Week 2)](#booking-calendar-ui-week-2)
10. [Testing](#testing)
11. [Environment variables](#environment-variables)
12. [Seed data](#seed-data)
13. [Project structure](#project-structure)
14. [Design decisions](#design-decisions)
15. [Troubleshooting](#troubleshooting)
16. [Roadmap](#roadmap)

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
    ROLES ||--o{ USERS : "assigned to"
    USERS ||--o{ BOOKINGS : "created_by"
    USERS ||--o{ PASSWORD_RESET_TOKENS : "requests"

    TENANTS {
        uuid id PK
        text name
        text slug UK "subdomain, globally unique"
        text plan "free | pro | enterprise"
        text timezone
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
        text notes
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

**Isolation boundary:** every table except `tenants` is scoped by `tenant_id`; `tenants` is scoped by its own `id`. All six tables have RLS enabled.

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
| 400 | `BAD_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_INVALID`, `INVALID_TOKEN` | Malformed request |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` | Not signed in / wrong credentials |
| 403 | `FORBIDDEN` | Signed in but not allowed (e.g. a member editing someone else's booking) |
| 404 | `NOT_FOUND` | Missing, **or belongs to another tenant** (deliberately indistinguishable) |
| 409 | `CONFLICT` | Unique constraint (e.g. email already registered) |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 100 KB |
| 422 | `VALIDATION_ERROR`, `IDEMPOTENCY_KEY_REUSED` | Valid JSON, invalid content |
| 429 | `RATE_LIMITED` | Too many auth attempts |
| 500 | `INTERNAL_ERROR` | Unexpected; details are logged, never leaked |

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
| PATCH | `/bookings/:id` | cookie | Partial update (200) |
| DELETE | `/bookings/:id` | cookie | Delete (204) |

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

Known limits (planned): bookings must start and end on the same day in the form, overlap detection between bookings is not enforced, and notes are plain text until the Week 4 real-time editor.

---

## Testing

```bash
# from server/  (API running + database seeded)
npm run test:isolation   # 8 RLS checks, incl. the new idempotency_keys table
npm run test:api         # 13 end-to-end checks: idempotency (replay, reuse, 8 concurrent), validation, RBAC, cross-tenant 404s
npm test                 # both

# from client/  (API running + database seeded)
npm test                 # renders the real app in jsdom against the real API: login, calendar, list, detail, create, validation, retry logic
```

In Docker: `docker compose exec server npm test`.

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

Docker Compose overrides the two connection URLs so the host is `db`.

---

## Seed data

Every seeded account uses the password **`Password123!`**.

| Organization (`slug`) | Plan | Timezone | Accounts |
|---|---|---|---|
| Brightside Dental (`brightside-dental`) | pro | America/New_York | `owner@brightside.test`, `admin@brightside.test`, `frontdesk@brightside.test` |
| Northwind Physio (`northwind-physio`) | enterprise | Europe/London | `owner@northwind.test`, `admin@northwind.test`, `therapist@northwind.test` |
| Atlas Coworking (`atlas-coworking`) | free | Asia/Karachi | `owner@atlas.test`, `admin@atlas.test`, `community@atlas.test` |

Each organization has 5 bookings (confirmed / pending / cancelled) dated relative to today. The seed is idempotent; `npm run seed:reset` wipes and re-seeds.

---

## Project structure

```
slotwise/
├── docker-compose.yml          # db + server + client
├── .env.example
├── server/
│   ├── Dockerfile
│   ├── scripts/                # verify-isolation.js, verify-bookings-api.js
│   └── src/
│       ├── config/env.js       # Zod env validation
│       ├── db/
│       │   ├── migrations/     # 001_init, 002_rls, 003_idempotency_and_booking_rules
│       │   ├── pool.js         # runtime pool + withTenant() + resolveTenant()
│       │   ├── admin.js        # owner pool (migrate/seed only)
│       │   ├── migrate.js      # tiny migration runner (+ creates app_user)
│       │   └── seed.js
│       ├── lib/                # schemas, bookingSchemas, idempotency, HttpError, asyncRouter
│       ├── middleware/         # auth, validate, errorHandler
│       ├── routes/             # auth.js, tenants.js, bookings.js
│       ├── app.js
│       └── index.js
└── client/
    ├── Dockerfile
    ├── tests/                  # jsdom UI + retry tests
    └── src/
        ├── components/         # AppLayout, Modal, BookingFormModal, BookingDetailModal, BookingRow, States, Field, ...
        ├── lib/                # api (retry), toast, dates, useApi, validation, useForm, AuthContext, BookingsContext
        └── pages/              # Calendar, BookingsList, Onboarding, Login, Register, ForgotPassword, ResetPassword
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
| Calendar looks empty | Seed bookings are dated relative to the day you seeded. Run `npm run seed:reset`, or create some |

---

## Roadmap

- [x] **Week 1:** Architecture, multi-tenant schema, RLS, auth UI
- [x] **Week 2:** Idempotent booking APIs, error schema, Postman collection, calendar/list UI, toasts and retry
- [ ] **Week 3:** Stripe subscriptions, pricing page, checkout, billing history, webhooks with retry logic
- [ ] **Week 4:** Real-time collaborative notes (Yjs CRDT + presence), Redis tenant-config cache, zero-downtime migrations, deployment
