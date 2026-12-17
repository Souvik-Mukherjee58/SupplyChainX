# Runbook: API not scrapeable (`ApiScrapeDown`)

**Meaning.** Prometheus could not scrape `/metrics` for two minutes. Either the API is down, or the scrape token no longer matches.

**First checks**

1. `GET /health`. If it fails, the process is down: check the platform's logs and restarts.
2. If `/health` works but scrapes fail with 403, then `METRICS_TOKEN` in the API differs from the token file Prometheus mounts (`ops/prometheus/prometheus.yml`). In production the API will not start without a 16+ character token (`backend/src/config/env.js::assertProductionSecrets`).

**Mitigation.** Restart, or roll back the last deploy; re-sync the metrics token from the secret store.

**Recovery check.** `up{job="supplychainx-api"} == 1`.

**Proof.** `ops/prometheus/tests/slo.rules.test.yml` (fires after two minutes down).
