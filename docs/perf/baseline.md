# Load & Performance Baseline (`k6`)

All figures below were measured directly from live `grafana/k6:0.55.0` runs against a single-host Docker Compose stack (`mongo:7.0.14` replica set `rs0`, `redis:7.4.1-alpine`, `ml` FastAPI uvicorn, `api` Express Node `22.14.0`, `worker` BullMQ, `web` nginx) seeded via `backend/scripts/seedLoadOrg.js` with a **synthetic** tenant (**5** warehouses, **20** suppliers, **2,000** SKUs, **10,000** inventory balances, **200,000** stock movements, **20** POs).

## Test Machine & Exact Commands

- **Host OS / Kernel**: `Linux ip-10-0-138-79 7.0.0-1018-aws #19-Ubuntu SMP PREEMPT x86_64 GNU/Linux` (GitHub Actions `ubuntu-latest`)
- **CPU / RAM**: `4` vCPUs — `Intel(R) Xeon(R) 6975P-C`, `15Gi` RAM (`3.0Gi` swap)
- **Seed Command**: `docker compose exec -T api node scripts/seedLoadOrg.js`
- **k6 Commands**:
  - Smoke (5 VUs, 1m): `docker run --rm --network "$NET" -v "$PWD/loadtests:/scripts:ro" grafana/k6:0.55.0 run -e API_BASE_URL=http://api:4000/api/v1 /scripts/smoke.js`
  - Load (ramp to 15 VUs, 2m): `... /scripts/load.js`
  - Stress (ramp 15 -> 35 -> 60 -> 90 VUs, 1m50s): `... /scripts/stress.js`

---

## Aggregate Measured Results (Before vs After B3)

- **BEFORE B3 Commit**: `9f281414bbf43a716d8afe63cbf832dce692f63b` (Run [`48979805095`](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/48979805095))
- **AFTER B3 Commit**: `0d1b52a5d77be7c295c8995ed8065eb6d3e5b780` (Run [`48980999575`](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/48980999575))
- **Saved logs** (every figure below is copied from these): [before, run 48979805095](../evidence/perf/benchmark-48979805095.txt), [after, run 48980999575](../evidence/perf/benchmark-48980999575.txt).

| Profile                    | Phase     |   Requests |          RPS |          Avg |    p50 (med) |          p95 |          p99 |      HTTP Fail Rate |
| -------------------------- | --------- | ---------: | -----------: | -----------: | -----------: | -----------: | -----------: | ------------------: |
| `smoke.js` (5 VUs)         | Before    |        875 |      14.42/s |     313.93ms |     314.58ms |     648.83ms |     788.09ms |       0.00% (0/875) |
| `smoke.js` (5 VUs)         | **After** |  **4,390** |  **72.87/s** |  **36.78ms** |  **21.87ms** | **117.26ms** | **184.06ms** |  **0.00% (0/4390)** |
| `load.js` (15 VUs)         | Before    |      1,857 |      15.41/s |     787.50ms |     792.39ms |        1.61s |        1.95s |      0.00% (0/1857) |
| `load.js` (15 VUs)         | **After** | **14,714** | **122.47/s** |  **70.71ms** |  **46.58ms** | **218.46ms** | **324.05ms** | **0.00% (0/14714)** |
| `stress.js` (up to 90 VUs) | Before    |      1,890 |      16.95/s |        2.61s |        2.25s |        6.10s |        9.16s |      0.00% (0/1890) |
| `stress.js` (up to 90 VUs) | **After** | **10,856** |  **98.55/s** | **389.47ms** | **331.34ms** |    **1.03s** |    **1.56s** | **0.00% (0/10856)** |

---

## Per-Endpoint Latency Breakdown (k6 Custom Trends)

### `smoke.js` (5 VUs, 1m)

| Endpoint                                | Metric                     | Before Avg / p95 / p99         | After Avg / p95 / p99             |
| --------------------------------------- | -------------------------- | ------------------------------ | --------------------------------- |
| `GET /api/v1/dashboard/summary`         | `ep_dashboard_summary_ms`  | 541.60ms / 762.12ms / 892.98ms | **51.21ms / 165.97ms / 221.51ms** |
| `GET /api/v1/inventory/balances`        | `ep_inventory_list_ms`     | 343.52ms / 534.35ms / 629.26ms | **26.09ms / 77.62ms / 119.09ms**  |
| `POST /api/v1/auth/login`               | `ep_login_ms`              | 180.67ms / 312.58ms / 430.94ms | **87.99ms / 130.77ms / 195.20ms** |
| `POST /api/v1/inventory/movements`      | `ep_stock_movement_ms`     | 137.55ms / 327.89ms / 449.13ms | **31.15ms / 64.48ms / 106.15ms**  |
| `POST /api/v1/procurement/requisitions` | `ep_requisition_create_ms` | 69.45ms / 219.58ms / 261.91ms  | **23.77ms / 51.29ms / 90.02ms**   |
| `POST /api/v1/forecast/demand`          | `ep_forecast_demand_ms`    | 56.82ms / 194.95ms / 298.34ms  | **29.81ms / 70.05ms / 109.84ms**  |

### `load.js` (15 VUs, 2m)

| Endpoint                                | Metric                     | Before Avg / p95 / p99      | After Avg / p95 / p99              |
| --------------------------------------- | -------------------------- | --------------------------- | ---------------------------------- |
| `GET /api/v1/dashboard/summary`         | `ep_dashboard_summary_ms`  | 1.11s / 1.89s / 2.17s       | **71.55ms / 245.34ms / 368.23ms**  |
| `GET /api/v1/inventory/balances`        | `ep_inventory_list_ms`     | 784.80ms / 1.31s / 1.70s    | **60.25ms / 182.18ms / 254.88ms**  |
| `POST /api/v1/inventory/movements`      | `ep_stock_movement_ms`     | 667.02ms / 1.34s / 1.66s    | **81.76ms / 230.06ms / 339.84ms**  |
| `POST /api/v1/procurement/requisitions` | `ep_requisition_create_ms` | 473.23ms / 1.07s / 1.29s    | **66.20ms / 199.59ms / 263.10ms**  |
| `POST /api/v1/auth/login`               | `ep_login_ms`              | 463.46ms / 889.67ms / 1.09s | **142.33ms / 277.20ms / 370.67ms** |
| `POST /api/v1/forecast/demand`          | `ep_forecast_demand_ms`    | 287.04ms / 805.10ms / 1.04s | **73.57ms / 186.91ms / 254.17ms**  |

### `stress.js` (Ramping to 90 VUs, 1m50s)

| Endpoint                                | Metric                     | Before Avg / p95 / p99 | After Avg / p95 / p99              |
| --------------------------------------- | -------------------------- | ---------------------- | ---------------------------------- |
| `GET /api/v1/dashboard/summary`         | `ep_dashboard_summary_ms`  | 2.58s / 5.30s / 6.16s  | **364.54ms / 897.03ms / 1.09s**    |
| `GET /api/v1/inventory/balances`        | `ep_inventory_list_ms`     | 2.36s / 5.00s / 5.68s  | **271.06ms / 668.50ms / 833.60ms** |
| `POST /api/v1/inventory/movements`      | `ep_stock_movement_ms`     | 3.76s / 9.63s / 14.06s | **632.89ms / 1.66s / 2.39s**       |
| `POST /api/v1/procurement/requisitions` | `ep_requisition_create_ms` | 2.62s / 6.27s / 6.90s  | **454.37ms / 1.04s / 1.18s**       |
| `POST /api/v1/auth/login`               | `ep_login_ms`              | 2.05s / 4.11s / 4.84s  | **387.40ms / 794.74ms / 928.42ms** |
| `POST /api/v1/forecast/demand`          | `ep_forecast_demand_ms`    | 1.89s / 4.62s / 5.64s  | **380.55ms / 929.20ms / 1.06s**    |

**CI Smoke Threshold Derivation (`loadtests/smoke.js`)**:
Measured post-B3 `smoke.js` `p(95)` is `117.26ms`. Per requirement (`p95 <= 2x baseline` and `errors < 1%`), `loadtests/smoke.js` enforces `http_req_duration: ['p(95)<235']` (`2 * 117.26ms = 234.52ms`), `http_req_failed: ['rate<0.01']`, and `supplychainx_errors: ['rate<0.01']`.
