# Deploying and rolling back

**Status: this is a guide. Slotwise has not been deployed to a cloud host yet**, so treat the first run as a rehearsal.

## What you need

| Piece | Notes |
|---|---|
| A host that runs containers | Two images: `server/` and `client/` (the default `production` stage of each Dockerfile). The host must allow WebSockets |
| Managed PostgreSQL 16 | The owner account needs `CREATEROLE` (the migration creates `app_user`). Superuser is **not** needed |
| Managed Redis (optional) | `rediss://…` URL. Needed if you run more than one API instance, so they can share notes and rate limits |
| HTTPS | Usually provided by the host |

## Environment variables for the API

```
NODE_ENV=production
CLIENT_ORIGIN=https://your-domain          # exactly the address people type, or WebSockets are refused
DATABASE_URL=postgresql://app_user:<APP_DB_PASSWORD>@<host>:5432/<db>
DATABASE_ADMIN_URL=postgresql://<owner>:<password>@<host>:5432/<db>   # migrations only
APP_DB_PASSWORD=<long random string>
JWT_SECRET=<long random string, 32+ characters>
REDIS_URL=rediss://...
TRUST_PROXY=1                              # number of reverse proxies in front of the API
COOKIE_SECURE=true
```

Keep these in the host's secret settings, never in the repository. The web container needs one:
`API_UPSTREAM=<api-host>:4000`. Its nginx resolves that name with Docker's internal DNS (`127.0.0.11` in
`client/nginx.conf`); on a host that is not Docker-based, change that `resolver` line.

The database URLs usually need TLS on managed services (add the parameters your provider documents).

## First deploy

1. Create the database and Redis.
2. Run the migrations once as a release step, using the API image: `node src/db/migrate.js`.
3. **Do not seed.** The demo accounts have a public password.
4. Start the API. Point the host's health check at `/health` and the traffic (readiness) check at `/ready`.
5. Start the web container and attach the domain.
6. Check: `/api/ready` says `ready`; sign up an organization; create a booking; open its notes in two browsers.
7. Stripe (optional): add a webhook endpoint `https://your-domain/api/webhooks/stripe` and set `STRIPE_WEBHOOK_SECRET`.

## Every later deploy

1. Back up the database (or confirm the provider's point-in-time recovery is on).
2. Migrate **before** switching the app. If the release has a contract step, stop before it:
   `node src/db/migrate.js --to=NNN` (see [MIGRATIONS.md](MIGRATIONS.md)).
3. Roll the API instances one at a time, waiting for `/ready`. On `SIGTERM` an instance stops reporting ready and
   saves open notes before exiting; give it at least 15 seconds.
4. Deploy the web container.
5. Watch the logs (JSON, one line per request, with `requestId`) for errors.
6. Once you are sure you will not roll back, run the contract step: `node src/db/migrate.js`.

## Rolling back

1. Redeploy the previous image tags (tag images with the git commit, not only `latest`).
2. Leave the database alone if the contract step has not run: the extra columns are harmless to the old code.
3. If it has run, follow "Rolling back" in [MIGRATIONS.md](MIGRATIONS.md).
4. Restore from backup only for damaged data: everything written since the backup is lost.

Practise steps 1 and 2 once while nothing depends on the site.
