# Mentor feedback and remaining work

Written after Week 4 feedback from Parallax Labs, and kept up to date as work is done.
Last updated: Week 6 (December 2026). Sections 2, 5 and 6 are kept as written before the work; the status columns in section 3 are current.

- [1. What Parallax told me](#1-what-parallax-told-me)
- [2. Feedback, checked against the code](#2-feedback-checked-against-the-code)
- [3. Remaining work, in priority order](#3-remaining-work-in-priority-order)
- [4. Known limitations I already document](#4-known-limitations-i-already-document)
- [5. Starter: CI with GitHub Actions](#5-starter-ci-with-github-actions)
- [6. Design sketch: scaling live notes across several servers](#6-design-sketch-scaling-live-notes-across-several-servers)
- [7. Getting considered for a role](#7-getting-considered-for-a-role)
- [8. Interview talking points](#8-interview-talking-points)
- [9. Housekeeping](#9-housekeeping)

---

## 1. What Parallax told me

### Opportunities at Parallax Labs

The internship is an educational program and does **not** come with a guaranteed job offer, so there is no automatic hiring pipeline. They do keep an eye on standout performers. After completing **Weeks 5 and 6** and graduating, I can:

1. apply through the **Careers page**, or
2. share my **final repo and CV** with Parallax Support so they can pass it to the engineering team if a relevant role opens.

Weeks 5 and 6 must still be submitted on the portal. Questions can be answered once everything is submitted.

### What stood out as strong

- **Database-enforced multi-tenancy:** PostgreSQL Row-Level Security (`withTenant`) for real tenant isolation, instead of relying only on `WHERE` clauses in application code.
- **Webhook reliability:** `FOR UPDATE` row locks (`stripe_event_begin`) for exactly-once Stripe webhook processing, and re-fetching objects from Stripe so out-of-order events cannot corrupt state.
- **Real-time architecture:** Yjs CRDT over WebSockets with origin validation, per-user connection caps, optimistic concurrency (`version`), and dedicated `verify-*.js` integration scripts.

### What to improve for a production codebase

1. **Horizontal scaling for WebSockets.** `server/src/realtime/rooms.js` keeps live Yjs rooms in an in-memory `Map` on a single Node process. Behind a load balancer with several instances, clients on different instances would not see each other. Needs Redis Pub/Sub (or sticky sessions with shared state).
2. **REST vs CRDT edge case.** A `PATCH` that updates `bookings.notes` through REST while a Yjs room is open and debouncing saves can overwrite, or be overwritten by, the room's save. Note edits should be routed strictly through the active Yjs room.

### What to deepen next (after Weeks 5 and 6)

1. **CI/CD and automated testing:** GitHub Actions that start Postgres + Redis and run the Vitest suite and every `verify-*.js` script on each push.
2. **Observability and deployment:** deploy the full stack with structured logging (for example Pino), `/health` and `/ready` checks, and Redis-backed rate limiting.

---

## 2. Feedback, checked against the code

I checked each point against what the repository actually does today.

| Mentor point | Is it accurate? | What the code does now | Verdict |
|---|---|---|---|
| Live rooms are in one process's memory | **Yes.** `live`, `opening` and `flushing` are module-level `Map`s in `rooms.js` | Correct for one server; with two servers, two people on the same booking could end up in different rooms and saving different states over each other | Real limitation (already listed in the README). Plan in section 6 |
| REST `PATCH notes` vs an open Yjs room | **Partly mitigated, not closed.** | Since Week 4 the route calls `replaceNotes()` after the SQL update: for a live room it applies the new text as a Yjs edit, otherwise it deletes the stored Yjs state so the next open re-seeds from `bookings.notes` | See the three remaining gaps below |
| CI should run everything with Postgres + Redis | **Yes.** There is no CI workflow in the repo yet | All tests run locally with `npm test`, but nothing runs them automatically | Starter workflow in section 5 |
| Structured logging, `/ready`, Redis-backed rate limiting | **Yes.** Current state: plain `console.log` request lines (with a request id), one `/health`, and `express-rate-limit` with the default in-memory store on the auth routes only | Works on one instance; counters would not be shared across instances, and there is no readiness distinction | Section 3, items 3 and 4 |

### The REST vs CRDT gaps, precisely

1. **A save can briefly overwrite the REST edit.** The route writes `bookings.notes` first and updates the live room after. If the room's debounced save runs between those two steps, it writes the *old* document text into `bookings.notes`. It is corrected by the next save, but the window exists.
2. **A room being opened can resurrect the old text.** If no room is live, the route deletes the stored Yjs state. A room that is loading at that exact moment may already have read the old state and will save it back.
3. **"Replace" discards recent typing.** For a live room the REST text replaces the whole document, so anything typed in the last moments is lost (that is the meaning of replace, but it is surprising).

**Proposed fix (small, high value):**

- Make notes **Yjs-owned**: remove `notes` from the REST fields that write the column directly. REST can still *request* a change.
- Route the request through one function, `applyRestNotes(tenantId, bookingId, text)`, that:
  - takes a **per-booking lock** shared with the room's save (a Postgres advisory lock, `pg_advisory_xact_lock(hashtext(bookingId))`, or an in-process mutex per room);
  - if the room is live, applies a **minimal diff** (not delete-all) so concurrent typing is preserved, and lets the room's save write the column;
  - if not live, updates `bookings.notes` and the stored state **in one transaction**.
- Add tests to `verify-realtime.js`: REST write while a save is pending; REST write while a room is loading; concurrent typing survives a REST write.

---

## 3. Remaining work, in priority order

Effort is a rough estimate for one person.

### A. Submissions (required)

| # | Task | Status |
|---|---|---|
| A1 | Submit **Week 5** (Redis cache + settings UI) | Submit on the portal if not done yet |
| A2 | Complete and submit **Week 6** | Built. **Do the exit survey first**, then submit |
| A3 | After Week 6: apply on the **Careers page** and/or send **repo + CV** to Parallax Support | Open (after submitting) |

### B. Engineering improvements suggested by the mentor

| # | Task | Why it matters | Effort | Status |
|---|---|---|---|---|
| B1 | **Fix the REST vs CRDT notes edge case** (section 2) | Prevents lost edits; small and testable | 0.5 day | **Done** (Week 6) |
| B2 | **CI with GitHub Actions** (Postgres + Redis services, all `verify-*.js`, Vitest, build) | Proves the code works on every push, and on a clean machine | 0.5 day | **Written**; first GitHub run still to be checked |
| B3 | **Structured logging (Pino)** with the existing request id on every line; log levels; no secrets in logs | Searchable, production-style logs | 0.5 day | **Done** (Week 6) |
| B4 | **`/health` vs `/ready`**: `/health` = process is alive; `/ready` = PostgreSQL reachable (Redis optional, reported but never required) | Load balancers and orchestrators need both | 0.25 day | **Done** (Week 6) |
| B5 | **Redis-backed rate limiting** (`rate-limit-redis`) for auth and booking creation, **failing open** if Redis is down (same principle as Week 5) | Limits shared across instances; consistent with the degradation design | 0.5 day | **Done** (Week 6, own Redis store, no extra package) |
| B6 | **Scale live notes across instances** with Redis Pub/Sub (section 6) | Removes the single-instance limit | 2 to 3 days | **Done** (Week 6) |
| B7 | **Deploy the full stack** to a cloud host with a managed Postgres and Redis; practice a deploy and a rollback | The brief asks for a deployed product | 1 to 2 days | Open. Guide: [DEPLOYMENT.md](DEPLOYMENT.md) |

### C. Items from the original project brief

| # | Task | Status |
|---|---|---|
| C1 | Zero-downtime database migrations: a written **expand/contract procedure** (add nullable column or default, deploy code that writes both, backfill, switch reads, then drop) and a demonstration on one real change | **Done** (Week 6): [MIGRATIONS.md](MIGRATIONS.md) |
| C2 | One-command Docker Compose startup, **verified on a machine where Docker runs** | Open until the CI Compose job passes; only rehearsed with substitute images |
| C3 | Redis cache for tenant configuration with invalidation | **Done in Week 5** |
| C4 | Stripe with webhooks, signature verification, duplicate handling | **Done in Week 3** (needs a Stripe test account; Pakistan is not a supported merchant country, so a CLI sandbox was used) |

### D. Quality work I would add (my own list)

| # | Task | Effort | Status |
|---|---|---|---|
| D1 | Browser end-to-end tests (Playwright) for the main flows: sign in, create a booking, edit notes in two browsers, change a setting | 1 day | **Done** (Week 6) |
| D2 | ESLint + Prettier, run in CI | 0.25 day | **Done** for ESLint; Prettier not added |
| D3 | Real email sending for password reset (today the link is printed in the server log) | 0.5 day | Open |
| D4 | Enforce plan limits (seats, bookings per month) using the cached tenant data | 1 day | Open |
| D5 | Resolve `npm audit` findings in dev tooling, one at a time (never `--force`) | 0.5 day | Reviewed, documented in the README; upgrades still open |
| D6 | Persist unsynced offline notes to IndexedDB so a closed tab cannot lose them | 1 day | Open |

---

## 4. Known limitations I already document

- Without Redis, each API instance keeps its own notes rooms and rate-limit counters.
- The per-user WebSocket cap and cache counters are per instance.
- Presence shows avatars and typing, **not remote cursors**; notes are plain text.
- A WebSocket stays open after the session expires, until it disconnects.
- If Redis is down at write time **and** the API restarts before Redis returns, one queued "delete this key" is lost; stale settings then live at most one TTL (about 5 minutes).
- Plan limits on the pricing cards are descriptive, not enforced (D4).
- The official Docker images and the CI workflow have not been run yet (C2, B2). No cloud deployment (B7).
- Dependency advisories that need major upgrades are open (D5).

---

## 5. Starter: CI with GitHub Actions

Save as `.github/workflows/ci.yml`. **I have not run this on GitHub yet**, so expect to adjust it on the first push and read the first run's logs carefully.

```yaml
name: CI

on:
  push:
  pull_request:

jobs:
  test:
    runs-on: ubuntu-latest

    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: postgres
          POSTGRES_DB: slotwise
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U postgres" --health-interval 5s --health-timeout 5s --health-retries 10
      redis:
        image: redis:7-alpine
        ports: ["6379:6379"]
        options: >-
          --health-cmd "redis-cli ping" --health-interval 5s --health-timeout 5s --health-retries 10

    env:
      NODE_ENV: test
      CLIENT_ORIGIN: http://localhost:5173
      DATABASE_ADMIN_URL: postgresql://postgres:postgres@localhost:5432/slotwise
      DATABASE_URL: postgresql://app_user:ci_app_password@localhost:5432/slotwise
      APP_DB_PASSWORD: ci_app_password
      JWT_SECRET: ci-only-secret-not-used-anywhere-else-0123456789
      REDIS_URL: redis://localhost:6379

    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
          cache-dependency-path: |
            server/package-lock.json
            client/package-lock.json

      - name: Install server
        working-directory: server
        run: npm ci
      - name: Migrate and seed
        working-directory: server
        run: npm run setup

      - name: Start API in the background
        working-directory: server
        run: |
          node src/index.js > api.log 2>&1 &
          for i in $(seq 1 30); do curl -sf http://localhost:4000/api/health && break; sleep 1; done

      - name: Server tests (isolation, API, billing, real-time, cache)
        working-directory: server
        run: npm test

      - name: Install client
        working-directory: client
        run: npm ci
      - name: Client tests and build
        working-directory: client
        run: |
          npm test
          npm run build

      - name: Show API log on failure
        if: failure()
        run: cat server/api.log
```

Notes for the first run: the test scripts reset and modify seed data, so CI should always start from a fresh database (it does, because the service container is new each run). Add a status badge to the README once it is green.

---

## 6. Design sketch: scaling live notes across several servers

**Problem:** each API instance has its own `Map` of rooms. Two people on the same booking connected to different instances never meet.

**Approach: one Redis channel per booking.**

1. Each instance keeps rooms in memory as today, and **subscribes** to `slotwise:room:<tenantId>:<bookingId>` while it has at least one local connection to that booking.
2. When a Yjs update or an awareness update originates from a local socket, the instance applies it locally, broadcasts to local sockets (as today), and **publishes** the raw bytes on the channel (tagged with an instance id so it ignores its own messages).
3. When an instance receives a published update, it applies it to its local document (Yjs updates are idempotent, so duplicates are harmless) and relays it to local sockets.
4. **Only one instance should write to PostgreSQL** per booking at a time, otherwise two instances persist concurrently. Options: a short Redis lock (`SET key id NX PX 5000`, renewed while saving) or accept both writing, since Yjs state merges, but make the `UPDATE bookings SET notes` deterministic (always from the merged document).
5. On a new connection, the instance loads the stored state, then asks peers for anything newer via the normal Yjs sync handshake (the first publish after subscribing carries the missing updates).
6. **Failure mode (consistent with Week 5):** if Redis is unreachable, an instance keeps serving its **local** room and queues nothing; users on different instances temporarily stop seeing each other, and re-sync when Redis returns (the CRDT merges everything). Presence is the only thing that degrades visibly.

**Tests to add:** two in-process API instances on different ports sharing one Redis; two clients, one per instance, typing at once; kill Redis mid-edit and verify convergence after it returns.

---

## 7. Getting considered for a role

Parallax confirmed the route. Steps, in order:

1. Submit Weeks 5 and 6 on the portal (A1, A2).
2. Make the repository easy to review: README current, `docs/` folder, tests passing, no secrets, no stray folders (section 9).
3. Improve it with the mentor's own suggestions (B1, B2, and ideally B3 to B5). Picking up exactly the feedback you were given is the strongest signal.
4. Send **repo link + CV** to Parallax Support, and apply on the **Careers page**. Keep the message short and specific (what was built, what you improved after feedback, what you want to do next).
5. Keep a **2-minute demo** ready (two browsers editing notes; Redis stopped and the app still working; a Stripe test payment).

---

## 8. Interview talking points

One sentence each, in plain language. Practise saying them out loud.

| Topic | What I built | Why it matters |
|---|---|---|
| **Multi-tenancy** | Every table carries `tenant_id`; PostgreSQL Row-Level Security enforces it; the API connects as a restricted role that cannot bypass it | A forgotten `WHERE` clause cannot leak another customer's data; I wrote tests that try to break it |
| **Idempotency** | `Idempotency-Key` stored in the same transaction as the booking | A network retry can never create a double booking, even with 8 simultaneous requests |
| **Webhooks** | Signature check on the raw body, event ids claimed under a row lock, re-fetch from Stripe | Duplicates, retries and out-of-order delivery are all safe |
| **Real time** | Yjs CRDT over WebSockets, server-stamped identities, saved-state confirmation by state vector | Two people can type in the same sentence and nothing is lost; the "saved" label is truthful |
| **Caching** | Redis cache-aside with write-through, a version guard, TTL jitter, single-flight, circuit breaker | Fast reads without ever risking stale data going backwards or taking the app down with Redis |
| **Failure design** | Degradation tested by really killing Redis under a running API | I can show it recovering by itself |
| **Honesty** | Limitations documented in the README | I know what the system does not do yet, and have a plan |

---

## 9. Housekeeping

- [ ] Delete leftover `venv/` and `.venv/` folders (the project is Node.js); make sure `.gitignore` contains `venv/` and `.venv/`.
- [ ] Never commit `.env`. The Stripe sandbox key that was pasted into a chat has expired with the sandbox; create a new one when needed and keep it only in `.env`.
- [ ] Before every push: `git status` must not list `.env`, `node_modules`, `dist`, `venv`.
- [ ] Keep one repository for the whole internship, and update the README with each week's work.
- [ ] Resume the learning sessions: the planned order was PostgreSQL setup, `.env` and Zod, schema design, Row-Level Security, the Express API, then the React forms. Being able to explain these without notes is what turns a good repo into a good interview.
