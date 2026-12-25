# Week 6 instructions

Final week of the Parallax Labs internship. This file records the task as given, the mentor suggestions being
implemented with it, and how each item will be judged "done". Written before the work started (24 December 2026).

## 1. The task, as given

> **Objectives & Tasks**
>
> - Taking your work from Week 5, write and test a zero-downtime database migration script against a 100k row seeded dataset.
> - Conduct a final UI polish: responsive audit, 404/500 error pages, and empty states.
> - Finalize dockerization of the full stack (frontend, backend, DB, Redis) in docker-compose.yml.
> - Write health check endpoints and finalize the README with architecture diagrams and setup instructions.
> - Perform a production build optimization for the frontend.
> - Mandatory End-of-Course Survey: Complete the exit survey on the platform before submitting your final project
>   deliverable to unlock your internship certificate.
>
> **Official documentation:** [Docker Compose](https://docs.docker.com/compose/)

## 2. Definition of done

| # | Task | Done when |
|---|---|---|
| W1 | Zero-downtime migration | An expand, backfill, validate, contract migration runs on 100,000 bookings while reads and writes continue; a test reports errors and latency during the run, compares it with a naive migration, and proves it can be interrupted and resumed |
| W2 | UI polish | Every page checked in a real browser at phone, tablet and desktop widths with no horizontal scrolling; real 404 and 500 pages; every list has an empty state |
| W3 | Docker | `docker compose up --build` starts database, migrations, Redis, API and a production web server, each with a health check |
| W4 | Health checks and README | `/api/health` (process alive) and `/api/ready` (can serve traffic); README has architecture diagrams and setup steps |
| W5 | Production build | Code splitting and caching headers, with bundle sizes measured before and after |
| W6 | Exit survey | **Only Fatima can do this**, on the portal, before submitting |

## 3. Mentor suggestions implemented alongside

From [`FEEDBACK_AND_ROADMAP.md`](FEEDBACK_AND_ROADMAP.md):

| ID | Suggestion | Done when |
|---|---|---|
| B1 | Close the REST vs CRDT notes edge case | All three gaps have a test that passes |
| B2 | CI with GitHub Actions | Workflow runs the server and client tests with PostgreSQL and Redis, and starts the Compose stack |
| B3 | Structured logging (Pino) | JSON lines with the request id; secrets never logged |
| B4 | `/health` and `/ready` | Same as W4 |
| B5 | Redis-backed rate limiting | Shared counters for auth and booking creation; requests still served if Redis is down |
| B6 | Live notes across several servers | Two API instances share a booking's notes through Redis Pub/Sub, including after a Redis outage |
| B7 | Cloud deployment | Needs Fatima's cloud account. A written deploy and rollback guide is provided; the deployment itself is not done |
| C1 | Written expand/contract procedure | `docs/MIGRATIONS.md` |
| C2 | Compose verified on a machine with Docker | The CI Compose job passes on GitHub |
| D1, D2 | Browser end-to-end tests, linting | Playwright flows and ESLint, both run in CI |

Not in scope (items from the "own list" that change product behaviour): real password-reset email, plan-limit
enforcement, offline notes in IndexedDB.

## 4. Order of work

1. Server: health and readiness, logging, rate limiting.
2. Notes: the REST edge case, then multi-server rooms.
3. Migration on 100k rows.
4. UI polish and build optimisation.
5. Docker, CI, linting, browser tests.
6. README and documents, then a full re-run from a clean copy and packaging.
