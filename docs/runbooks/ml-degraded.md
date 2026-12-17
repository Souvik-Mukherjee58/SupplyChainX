# Runbook: ML predictions failing (`MlPredictionErrors`)

**Meaning.** More than 5% of the API's calls to the ML service failed over 10 minutes. Forecasts, delay predictions and anomaly checks degrade to their fallbacks; stock and procurement keep working.

**First checks**

1. `GET /health` on the ML service: models loaded and registry integrity.
2. Token mismatch: the API's `ML_INTERNAL_TOKEN` must equal the ML service's. A mismatch shows as 401s in the ML logs.
3. Timeouts: `ML_TIMEOUT_MS` (default 5000) against the ML service's latency.

**Mitigation**

- Restart the ML service; models are verified by SHA-256 on load.
- Anomaly checks that failed land in the DLQ; replay them once the service is back ([dead-letter-queue.md](dead-letter-queue.md)).

**Recovery check.** The error ratio drops under 5% and the alert resolves.

**Proof.** `ops/prometheus/tests/slo.rules.test.yml` (10% failures page, 1% do not); [chaos.md](chaos.md) (ML down keeps the API serving).
