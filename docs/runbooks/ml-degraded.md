# Runbook: ML predictions failing (`MlPredictionErrors`)

**Meaning.** More than 5% of the API's calls to the ML service failed over 10 minutes. Forecasts, delay predictions and anomaly checks degrade to their fallbacks; stock and procurement keep working.

**First checks**

1. `GET /health` on the ML service: models loaded and registry integrity.
2. Token mismatch: the API's `ML_INTERNAL_TOKEN` must equal the ML service's. A mismatch shows as 401s in the ML logs.
3. Timeouts: `ML_TIMEOUT_MS` (default 5000) against the ML service's latency.

**Mitigation**

- Restart the ML service; models are verified by SHA-256 on load.
- `/ready` stays 200 with `status: "degraded"` and `ml: "down"`; the API is not taken out of rotation.
- Anomaly checks that hit an outage (connection refused, timeout, 5xx, 429) retry by themselves: 1 s, 2 s, 4 s ... capped at 5 minutes, 15 attempts, about 33.5 minutes in all (`backend/src/queues/retryPolicy.js`). They complete once the service is back. An ML rejection of the request (other 4xx) is dead-lettered at once, since retrying cannot help.
- Anomaly checks still failing after the window land in the DLQ; replay them once the service is back ([dead-letter-queue.md](dead-letter-queue.md)).
- Auto-reorders do not wait for ML: they are drafted from issue history (`historical_fallback` in the requisition notes).

**Recovery check.** The error ratio drops under 5% and the alert resolves.

**Proof.** `ops/prometheus/tests/slo.rules.test.yml` (10% failures page, 1% do not); [chaos.md](chaos.md) (ML down keeps the API serving).
