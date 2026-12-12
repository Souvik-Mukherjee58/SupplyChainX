# Service Level Objectives (SLOs) & Error Budget Policy (B7)

Targets below are grounded in our measured `load.js` baseline (15 VUs, `122.47 RPS`, aggregate `p95=218.46ms`, `0.00%` errors) and `smoke.js` (`p95=117.26ms`).

## 1. Service Level Indicators (SLIs) & Targets (30-Day Rolling Window)

| Service / Journey                        | SLI Definition                                                                                | Objective Target                                               | Measured Baseline                                              |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| **API Availability**                     | Non-5xx HTTP ratio `1 - (5xx / total)` across `/api/v1/*`                                     | **`>= 99.9%`** (43.2m budget / 30d)                            | `100.00%` across 29,960 requests (`smoke` + `load` + `stress`) |
| **Read Latency (Dashboard & Inventory)** | `p95` duration on `GET /api/v1/dashboard/summary`, `GET /api/v1/inventory/balances`           | **`p95 <= 350ms`**                                             | `245.34ms` / `182.18ms` under 15-VU steady load                |
| **Write Latency (Movements & POs)**      | `p95` duration on `POST /api/v1/inventory/movements`, `POST /api/v1/procurement/requisitions` | **`p95 <= 400ms`**                                             | `230.06ms` / `199.59ms` under 15-VU steady load                |
| **ML Forecast RPC**                      | `p95` duration on `POST /api/v1/forecast/demand` (`ML_TIMEOUT_MS=5000`)                       | **`p95 <= 350ms`**, fallback cache availability **`>= 99.9%`** | `186.91ms` under 15-VU steady load                             |
| **Outbox -> Worker Completion**          | Time from `OutboxEvent` creation (`PENDING`) to BullMQ job completion (`COMPLETED`)           | **`p95 <= 5s`** (`outbox_lag_seconds < 30s`)                   | Verified in Compose worker round-trip (`< 3s` typical)         |
| **Background Job Delivery**              | Percentage of non-poison jobs completing without DLQ                                          | **`>= 99.95%`**                                                | `100%` excluding intentional injected failures                 |

## 2. Error Budget Policy

Monthly error budget for API availability (`99.9%`) is **0.1% failed requests** (`43.2` minutes equivalent outage):

1. **Budget Remaining `> 50%` (Normal Velocity)**: Feature releases, ML shadow evaluations, and schema migrations proceed normally.
2. **Budget Remaining `10%–50%` (Caution)**: Freeze non-critical deploys; prioritize latency regressions and retry storms.
3. **Budget Exhausted (`<= 10%` remaining)**: Feature freeze enforced; engineering effort dedicated exclusively to reliability fixes, post-mortems, and reverting offending commits/models.

## 3. Multi-Window Alert Rules (Prometheus Query Expressions)

| Alert                     | Window & Threshold                                                                                                 | Action                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `SloAvailabilityFastBurn` | `5m` error rate `> 1.44%` (14.4x burn rate) **AND** `1h` `> 0.72%`                                                 | **Page on-call immediately**; evaluate rollback (`docs/runbooks/deploy.md`) |
| `SloReadLatencyBreach`    | `histogram_quantile(0.95, ... supplychainx_http_request_duration_seconds_bucket{route=~"/api/v1/(dashboard         | inventory).*"}) > 0.35`for`10m`                                             | Warning; verify Redis cache hit rate & Mongo `IXSCAN` health |
| `SloOutboxLagBreach`      | `supplychainx_outbox_lag_seconds > 30` for `3m`                                                                    | Warning -> inspect `worker` container health & BullMQ backlog               |
| `SloMlDependencyDegraded` | `histogram_quantile(0.95, ... ml_prediction_duration_seconds_bucket) > 0.5` OR ML HTTP error ratio `> 2%` for `5m` | Page; confirm stale forecast cache fallback & check `ml-service` health     |
