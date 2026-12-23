# Deploying SupplyChainX

The coding agent prepares everything but never deploys, creates accounts or handles secrets. These steps are for the owner. Two layouts are ready:

| Layout      | File                      | Cost               | Shape                                                                                                                                                                  |
| ----------- | ------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Free        | `render.free.yaml`        | Free plans only    | ML and API as free web services, the queue worker inside the API (`WORKER_IN_PROCESS=true`), the web app as a static site, external MongoDB Atlas M0 and Upstash Redis |
| Production  | `render.yaml`             | Paid starter plans | Private ML service, separate worker, web service                                                                                                                       |
| Self-hosted | `docker-compose.prod.yml` | Your server        | Everything in containers; only the web port is published                                                                                                               |

## Free layout on Render

### 1. Accounts

1. **MongoDB Atlas**: create a free M0 cluster. Add a database user, and allow network access from anywhere (`0.0.0.0/0`), because Render's free outbound addresses are not fixed. Copy the `mongodb+srv://` connection string, with the database name `supplychainx` in the path.
2. **Upstash**: create a free Redis database with TLS. Copy its `rediss://` URL. The free tier has a daily command limit; the in-process worker polls, so watch usage.
3. **Render**: sign in with GitHub and give it access to this repository.

### 2. Create the Blueprint

In Render, choose New, Blueprint, pick this repository, and point it at `render.free.yaml`. Render creates `supplychainx-ml-free`, `supplychainx-api-free`, `supplychainx-web-free` and the environment group `supplychainx-free-shared`. Render generates `ML_INTERNAL_TOKEN`, `METRICS_TOKEN`, `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` once.

### 3. Fill in the variables marked `sync: false`

Values come from the accounts above and from the service URLs Render shows. Names only here:

| Service                 | Variable         | Value                                            |
| ----------------------- | ---------------- | ------------------------------------------------ |
| `supplychainx-api-free` | `MONGO_URI`      | Atlas connection string                          |
| `supplychainx-api-free` | `REDIS_URL`      | Upstash `rediss://` URL                          |
| `supplychainx-api-free` | `CORS_ORIGIN`    | The static site's URL (exact, no trailing slash) |
| `supplychainx-api-free` | `ML_SERVICE_URL` | The ML service's URL                             |
| `supplychainx-web-free` | `VITE_API_URL`   | The API's URL followed by `/api/v1`              |

Then redeploy the static site so it is built with `VITE_API_URL`.

### 4. Smoke check

1. `GET <api>/healthz` returns 200 (`/health` is an alias). The first request after an idle period can take up to a minute while the free service wakes.
2. `GET <api>/ready` returns 200 with `db` and `redis` up. `status: "degraded"` with `ml: "down"` means the API is serving but the ML service is not.
3. Open the static site, register a new organisation with made-up data, add a warehouse and a product, and record a receipt. The stock should appear on the dashboard.
4. Reload the page: you stay signed in. This checks the cross-site refresh cookie (`COOKIE_SAMESITE=none`).

### 5. Uptime checks (optional)

Set the repository variable `DEPLOY_URL` to the API's URL. The `Uptime` workflow then checks `/health` and `/ready` every 30 minutes. Without the variable, it skips.

Note that scheduled checks keep the free API awake for part of the month. Free instance hours are limited, so leave `DEPLOY_URL` unset if you would rather the service sleep.

## Production layout (`render.yaml`)

Same accounts, but paid plans: a private ML service, a separate worker, and starter instances. Every secret is `sync: false`; [OWNER-TASKS.md](OWNER-TASKS.md) lists them by name. `ML_SERVICE_URL` comes from the private service's `hostport`, which the API reads as `http://host:port`.

## Self-hosted (`docker-compose.prod.yml`)

Export `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ML_INTERNAL_TOKEN`, `METRICS_TOKEN`, `CORS_ORIGIN` and `REDIS_PASSWORD`, then run `docker compose -f docker-compose.prod.yml up -d --build --wait`. Compose refuses to start if any of them is missing. Only the web container listens (port `WEB_PORT`, default 80); put TLS in front of it. `scripts/ops/check-prod-compose.mjs` checks these guarantees and runs in CI.

Backups: [backup-restore.md](runbooks/backup-restore.md). Alerts and runbooks: [slo.md](slo.md).
