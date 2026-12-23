# Observability — Metrics, Logs & Alerts (B1)

SupplyChainX exposes Prometheus metrics on both the Node.js Express API and Python FastAPI ML service, correlates every asynchronous flow via `X-Request-Id`, and monitors queues, outbox lag, HTTP latency, and ML inference performance.

## 1. `/metrics` Endpoint Security Model

Both services expose `GET /metrics` in Prometheus text format **strictly for internal scrapers**:

- Requests bearing `X-Forwarded-For` are rejected (`403 Forbidden`).
- Access needs `METRICS_TOKEN`, sent as `X-Metrics-Token` or `Authorization: Bearer <token>` and compared in constant time. The ML service token is never accepted. In production the token is always required, and the API refuses to start without a 16+ character one (`backend/src/config/env.js::assertProductionSecrets`). Outside production, a direct loopback or private-network caller without a token is also allowed, for local scraping.

## 2. Backend API Metrics (`GET /metrics`)

Implemented in [metrics.js](../backend/src/observability/metrics.js) using `prom-client` (default Node.js metrics prefixed with `supplychainx_`):

| Metric Name                                   | Type      | Labels                           | Description                                                                                             |
| :-------------------------------------------- | :-------- | :------------------------------- | :------------------------------------------------------------------------------------------------------ |
| `supplychainx_http_requests_total`            | Counter   | `method`, `route`, `status_code` | Total HTTP API requests completed                                                                       |
| `supplychainx_http_request_errors_total`      | Counter   | `method`, `route`, `status_code` | Total HTTP responses with `status_code >= 500`                                                          |
| `supplychainx_http_request_duration_seconds`  | Histogram | `method`, `route`, `status_code` | Request duration (`0.005s` to `5s` buckets)                                                             |
| `supplychainx_bullmq_queue_depth`             | Gauge     | `queue`, `state`                 | Live BullMQ job counts (`waiting`, `active`, `delayed`)                                                 |
| `supplychainx_bullmq_job_duration_seconds`    | Histogram | `job_name`, `outcome`            | Worker job execution latency (`ok`, `deduplicated`, `error`)                                            |
| `supplychainx_post_commit_failures_total`     | Counter   | `job_name`                       | Side effects (real-time publish) that failed after their job committed; retried on redelivery (ADR-038) |
| `supplychainx_dlq_size`                       | Gauge     | `status`                         | Dead-letter queue records (`PENDING`, `REPLAYED`)                                                       |
| `supplychainx_outbox_pending_total`           | Gauge     | —                                | Count of `PENDING` transactional outbox events                                                          |
| `supplychainx_outbox_lag_seconds`             | Gauge     | —                                | Age in seconds of the oldest `PENDING` outbox event                                                     |
| `supplychainx_ml_prediction_duration_seconds` | Histogram | `model`, `version`, `outcome`    | Outbound RPC duration to `ml-service`                                                                   |

## 3. ML Service Metrics (`GET http://ml:8000/metrics`)

Implemented in [observability.py](../ml-service/app/observability.py):

| Metric Name                      | Type      | Labels                                         | Description                                              |
| :------------------------------- | :-------- | :--------------------------------------------- | :------------------------------------------------------- |
| `ml_http_requests_total`         | Counter   | `method`, `path`, `status_code`                | Total HTTP requests to FastAPI ML endpoints              |
| `ml_http_errors_total`           | Counter   | `method`, `path`, `status_code`                | Total 5xx errors in ML service                           |
| `ml_prediction_duration_seconds` | Histogram | `model`, `version`, `outcome`                  | In-process ML inference latency                          |
| `ml_active_model_info`           | Gauge     | `model`, `version`, `algorithm`, `is_baseline` | Active model metadata loaded from SHA-256 registry (`1`) |

## 4. End-to-End Request Tracing & Structured Logs

1. Incoming API requests receive a normalized `req.id` from `X-Request-Id` (or generated UUID) and echo `X-Request-Id` back on every response.
2. Mutating services write `requestId: req.id` onto `OutboxEvent` records within the same MongoDB transaction.
3. Both the BullMQ dispatcher and worker (`worker.js`) log `{ requestId, outboxEventId, eventKey }` and propagate `requestId` into workflow processors (`processLowStockReorder`, `processAnomalyCheck`).
4. Every outbound `fetchWithTimeout` RPC (`forecast`, `anomaly`, `delay`) attaches header `X-Request-Id: <requestId>`, which the FastAPI middleware binds to structured JSON logs (`ts`, `level`, `requestId`, `method`, `path`, `status`, `durationMs`).

## 5. Alert Rules (Prometheus / Alertmanager)

```yaml
groups:
  - name: supplychainx-core
    rules:
      - alert: ApiHigh5xxRate
        expr: |
          sum(rate(supplychainx_http_request_errors_total[5m]))
          / clamp_min(sum(rate(supplychainx_http_requests_total[5m])), 1) > 0.01
        for: 5m
        labels:
          severity: page
      - alert: OutboxRelayLagHigh
        expr: supplychainx_outbox_lag_seconds > 30
        for: 3m
        labels:
          severity: warning
      - alert: DeadLetterQueueBacklog
        expr: supplychainx_dlq_size{status="PENDING"} > 0
        for: 5m
        labels:
          severity: page
      - alert: MlInferenceP95High
        expr: |
          histogram_quantile(0.95, sum(rate(ml_prediction_duration_seconds_bucket[5m])) by (le)) > 0.5
        for: 5m
        labels:
          severity: warning
```
