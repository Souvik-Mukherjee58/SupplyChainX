# Runbook: API availability burn (`ApiAvailabilityFastBurn`, `ApiAvailabilitySlowBurn`, `ApiAvailabilityBudgetDrain`)

**Meaning.** The share of `/api/v1` requests answered with a 5xx is consuming the 30-day error budget faster than the SLO allows (99.9%; [slo.md](../slo.md)). Fast burn: 14.4x, budget gone in about two days. Slow burn: 6x. Budget drain: 1x for three days.

**First checks**

1. Which routes fail: `sum by (route, status_code) (rate(supplychainx_http_requests_total{status_code=~"5.."}[5m]))`.
2. Dependencies: `GET /ready` names the failing one (`db`, `redis`: 503). `ml: down` gives 200 `degraded`, see `ml-degraded.md`.
3. Recent deploys: if the burn started with a release, roll back first and investigate after ([deploy.md](deploy.md)).

**Mitigation**

- MongoDB unreachable or primary missing: see the step-down behaviour in [chaos.md](chaos.md). Writes retry once a primary is elected.
- One route failing: check the API logs for that route's request ids (`X-Request-Id`).
- Redis down does not cause 5xx: the rate limiter fails safe and outbox events wait ([chaos.md](chaos.md)).

**Recovery check.** `slo:api_errors:ratio_rate5m` is back under 0.001 and the alert has resolved.

**Proof the alert works.** `ops/prometheus/tests/slo.rules.test.yml` (fires at 5% errors, stays quiet within budget, a 10-minute 5% spike does not page).
