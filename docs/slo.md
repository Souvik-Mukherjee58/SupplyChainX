# Service level objectives

Alerting rules: `ops/prometheus/rules/slo.rules.yml`. Unit tests: `ops/prometheus/tests/slo.rules.test.yml` (run by the `prometheus-rules` CI job; [promtool.txt](evidence/phase4/promtool.txt)). Every alert links a runbook in `docs/runbooks/`.

## Objectives (30-day window)

| SLI             | Definition                                                                                                        | Objective                | Error budget                |
| --------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------- |
| Availability    | Share of `/api/v1` requests not answered with 5xx (`supplychainx_http_requests_total`)                            | 99.9%                    | 0.1% of requests            |
| Latency         | Share of `/api/v1` requests finished within 0.5 s (`supplychainx_http_request_duration_seconds_bucket{le="0.5"}`) | 99%                      | 1% of requests              |
| Background work | Oldest PENDING outbox event (`supplychainx_outbox_lag_seconds`)                                                   | under 30 s               | alert after 5 minutes over  |
| ML dependency   | Share of failed ML predictions (`supplychainx_ml_prediction_duration_seconds_count{outcome="error"}`)             | under 5% over 10 minutes | alert after 10 minutes over |

The latency SLI uses the 0.5 s bucket because the duration histogram has no 0.35 s bucket, and an SLI must be a ratio of real bucket counts.

## Alerts (multi-window, multi-burn-rate)

| Alert                                       | Fires when                                                      | Severity | Runbook                                                       |
| ------------------------------------------- | --------------------------------------------------------------- | -------- | ------------------------------------------------------------- |
| `ApiAvailabilityFastBurn`                   | Error ratio above 14.4x budget over 1 h **and** 5 min           | page     | [api-availability-burn.md](runbooks/api-availability-burn.md) |
| `ApiAvailabilitySlowBurn`                   | Above 6x over 6 h **and** 30 min                                | page     | same                                                          |
| `ApiAvailabilityBudgetDrain`                | Above 1x over 3 d **and** 6 h                                   | ticket   | same                                                          |
| `ApiLatencyFastBurn` / `ApiLatencySlowBurn` | Slow ratio above 14.4x / 6x of the latency budget, same windows | page     | [api-latency-burn.md](runbooks/api-latency-burn.md)           |
| `OutboxLagHigh`                             | Lag above 30 s for 5 min                                        | page     | [outbox-lag.md](runbooks/outbox-lag.md)                       |
| `DeadLetterQueueGrowing`                    | PENDING dead letters grew over 30 min, for 10 min               | ticket   | [dead-letter-queue.md](runbooks/dead-letter-queue.md)         |
| `MlPredictionErrors`                        | Over 5% failed for 10 min                                       | page     | [ml-degraded.md](runbooks/ml-degraded.md)                     |
| `ApiScrapeDown`                             | `up == 0` for 2 min                                             | page     | [api-down.md](runbooks/api-down.md)                           |

What the unit tests prove: each alert fires on a breaching series and stays silent on a healthy one. A 10-minute spike at 5% errors does not page, while a 10-minute spike at 50% pages and then resolves.

## Error budget policy

1. Over half the budget left: normal releases.
2. 10% to 50% left: no risky releases; work on whatever is burning the budget.
3. Under 10% left: releases stop except for reliability fixes and rollbacks.

## Load and latency evidence

The CI gate is the strict k6 smoke (`loadtests/smoke.js`, steady-phase p95 under 235 ms). Its baseline run is in [k6-smoke.txt](evidence/baseline/ci-49314881784/k6-smoke.txt), and its flakiness on shared runners is recorded in [blockers.md](quality/blockers.md). The rate-based load profile (`loadtests/load.js`: 20 iterations/s for 2 minutes, p95 under 400 ms, p99 under 800 ms, no dropped iterations) runs in the `K6 Benchmark & Profiling` workflow.
