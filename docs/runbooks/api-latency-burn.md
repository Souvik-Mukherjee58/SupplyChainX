# Runbook: API latency burn (`ApiLatencyFastBurn`, `ApiLatencySlowBurn`)

**Meaning.** More than the allowed 1% of `/api/v1` requests take longer than 0.5 s ([slo.md](../slo.md)).

**First checks**

1. Slowest routes: `histogram_quantile(0.95, sum by (le, route) (rate(supplychainx_http_request_duration_seconds_bucket[5m])))`.
2. Event-loop pressure: CPU of the API container. Large uploads are bounded and do not block `/ready` (`backend/tests/integration/upload-limits.test.js`).
3. MongoDB: slow queries and missing indexes on the slow route's collection.

**Mitigation**

- Scale the API horizontally; it is stateless.
- A slow ML call: forecasts fall back to cached values, so check `MlPredictionErrors` ([ml-degraded.md](ml-degraded.md)).

**Recovery check.** `slo:api_slow:ratio_rate5m` is back under 0.01.

**Proof the alert works.** `ops/prometheus/tests/slo.rules.test.yml` (30% slow fires both, 0.5% slow fires neither).
