# Deployment Runbook (B8)

## 1. Required External Infrastructure (NEEDS-USER)

SupplyChainX requires two managed stateful backends plus runtime secrets in production (never committed to Git):

| Item                 | Where Used            | Requirement                                                                           |
| :------------------- | :-------------------- | :------------------------------------------------------------------------------------ |
| `MONGO_URI`          | `api`, `worker`       | MongoDB Atlas M10+ (or replica set `rs0`) supporting multi-document ACID transactions |
| `REDIS_URL`          | `api`, `worker`       | Managed Redis 7+ (TLS `rediss://` supported via `ioredis`) for BullMQ & rate limits   |
| `JWT_ACCESS_SECRET`  | `api`, `worker`       | 32+ char CSPRNG secret (`openssl rand -hex 32`)                                       |
| `JWT_REFRESH_SECRET` | `api`, `worker`       | Separate 32+ char CSPRNG secret                                                       |
| `ML_INTERNAL_TOKEN`  | `api`, `worker`, `ml` | Shared 32+ char internal RPC token between Node services and FastAPI                  |
| `METRICS_TOKEN`      | `api`, `ml`           | Secret token required in `X-Metrics-Token` for Prometheus scraping outside localhost  |
| `CORS_ORIGIN`        | `api`                 | Public frontend URL (e.g. `https://supplychainx.example.com`)                         |
| `VITE_API_URL`       | `web`                 | Public API base URL ending in `/api/v1`                                               |

See `.env.example` for complete configuration keys and defaults.

## 2. Container Hardening

All three Docker images (`backend/Dockerfile`, `ml-service/Dockerfile`, `frontend/Dockerfile`) enforce:

- Non-root runtime users (`node` on API/worker, `appuser` on ML, `nginx` on port `8080` on web).
- Explicit `HEALTHCHECK` instructions against `/ready` (API; MongoDB and Redis required, ML reported), `/health` (ML), and static `/` (Web).

## 3. Deploying via Render Blueprint (`render.yaml`)

1. Provision a MongoDB Atlas replica set and Managed Redis instance (`NEEDS-USER`).
2. Connect the repository in Render using Blueprints (`render.yaml`), which defines:
   - `supplychainx-ml` (private service, SHA-256 verified model registry at `/app/registry`)
   - `supplychainx-api` (web service, health check `/healthz`: liveness, so a database outage does not restart it)
   - `supplychainx-worker` (background worker running `node src/worker.js`)
   - `supplychainx-web` (nginx reverse proxy on port `8080`)
3. Populate every `sync: false` secret marked `NEEDS-USER` in the Render dashboard.
4. Trigger deploy.

### Alternative: Self-Hosted Docker Compose Production Profile

```bash
export MONGO_URI="mongodb+srv://..."
export REDIS_URL="rediss://..."
export JWT_ACCESS_SECRET="..."
export JWT_REFRESH_SECRET="..."
export CORS_ORIGIN="https://app.example.com"
export ML_INTERNAL_TOKEN="..."
export METRICS_TOKEN="..."

docker compose --profile prod -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

## 4. Seeded Synthetic Demo Organization

All benchmark / demo data is clearly labelled **synthetic** (`SYN-WH-*`, `SYN-SKU-*`, `synthetic benchmark movement`).

```bash
# Full realistic benchmark dataset (5 warehouses, 2,000 SKUs, 200,000 movements)
docker compose exec api node scripts/seedLoadOrg.js

# Lightweight demo preview (faster startup on small tiers)
SEED_SKUS=100 SEED_MOVEMENTS=5000 docker compose exec api node scripts/seedLoadOrg.js
```

## 5. Post-Deploy Smoke Verification

Run the zero-dependency smoke script against the live URL:

```bash
BASE_URL=https://supplychainx-api.onrender.com node scripts/smoke-deploy.mjs
```

Expected output checks `/health`, `/ready` (DB + Redis required; ML reported, `degraded` when down), auth register/login, `/api/v1/dashboard/summary`, and `/api/v1/products`.

## 6. Rollback Procedure

1. **Application Rollback**: In Render (or Docker host), re-deploy the previous green release image tag / Git commit SHA; check `/ready` returns `200` with `{ db: "up", redis: "up", ml: "up" }`.
2. **ML Model Rollback**: If a newly promoted ML artifact degrades live predictions or drift alerts trigger:
   ```bash
   python ml-service/scripts/rollback_model.py --model demand_forecast --version <prev-version>
   ```
   Verify SHA-256 integrity and restart `supplychainx-ml` (see `docs/runbook.md` for full details).
3. **Database Compatibility**: Indexes are additive; rolling back an API image does not require destructive schema drops.
