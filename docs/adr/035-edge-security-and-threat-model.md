# ADR-035: Metrics Need Their Own Token, CORS Matches Exactly, and Every Threat Names Its Test

## Status

Accepted

## Context

- Both services' `/metrics` accepted the ML internal token, and the API compared tokens with `===`.
- In production, a private-network caller could scrape without any token, and a production API could start without `METRICS_TOKEN`.
- CORS echoed the configured origin to foreign origins.
- There was no threat model.

## Decision

1. `/metrics` on the API (`backend/src/observability/metrics.js::isInternalMetricsRequest`) and on the ML service (`ml-service/app/observability.py::_is_internal_caller`) takes only `METRICS_TOKEN`, as `X-Metrics-Token` or a Bearer header, compared in constant time. Once a token is configured it is always required; in production the API refuses to start without one (`backend/src/config/env.js::assertProductionSecrets`).
2. CORS uses an exact-match origin function; any other origin gets no `Access-Control-Allow-Origin`.
3. [security.md](../security.md) is a STRIDE threat model in which every threat links to the test that proves its control, and open items are named.

## Proof

- `backend/tests/integration/security-hardening.test.js` ([before](../evidence/phase3/security-before-fix.txt)).
- `ml-service/tests/test_metrics_token.py` ([before](../evidence/phase4/ml-metrics-token-before-fix.txt)).

## Consequences

Prometheus must mount the metrics token as a file (`ops/prometheus/prometheus.yml`). Scraping production without it fails fast with 403, and the `ApiScrapeDown` alert says why.
