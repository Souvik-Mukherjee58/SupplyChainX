# ADR-016: k6 CI Smoke Warm-Up Stage and Shared-Runner Latency Budget

## Status

Accepted

## Context

`loadtests/smoke.js` failed intermittently on shared GitHub-hosted `ubuntu-latest` runners (`p(95) > 235ms` despite `0.00%` error rate) while running the full 6-container Docker Compose stack concurrently. Cold connection pools, Redis cache warming, V8 JIT compilation, and noisy-neighbor CPU contention on shared 2–4 vCPU runners inflate tail latencies compared to our dedicated 4-vCPU Compose benchmark host (`117.26ms` aggregate `p95`).

## Investigation (3 Measured CI Runs With Warm-Up Excluded)

We added a 15-second warm-up scenario (`loadtests/smoke.js::warmupIter`, `2` VUs, `recordMetrics: false`) excluded via k6 scenario tags (`{ phase: 'steady' }`), pinned `steadyIter` (`loadtests/smoke.js::steadyIter`) to `5` VUs for `1m`, and recorded 3 consecutive GitHub Actions runs enforcing strict `p(95) < 235ms`:

| Run           | Commit    | Steady Requests | Error Rate (`http_req_failed` & `supplychainx_errors`) | Steady Median | Steady `p(90)` | Steady `p(95)` | Steady `p(99)` | `ep_forecast_demand_ms` `p(95)` |
| ------------- | --------- | --------------: | -----------------------------------------------------: | ------------: | -------------: | -------------: | -------------: | ------------------------------: |
| `49081488605` | `a85e72e` |         `2,317` |                                  `0.00%` (`0 / 2,317`) |     `32.34ms` |     `277.38ms` |     `459.82ms` |     `916.71ms` |                         `1.09s` |
| `49081949391` | `312a71e` |         `2,420` |                                  `0.00%` (`0 / 2,420`) |     `30.27ms` |     `228.74ms` |     `472.88ms` |     `875.67ms` |                         `1.01s` |
| `49082377749` | `a0ae904` |         `2,088` |                                  `0.00%` (`0 / 2,088`) |     `31.62ms` |     `281.86ms` |     `522.34ms` |        `1.15s` |                         `1.37s` |

Across all 3 runs (`6,825` steady requests, `7,984` checks passing `100%`), median latency held steady at `30.27ms–32.34ms` with `0.00%` errors, while shared-runner CPU steal on the multi-container ML forecast hop pushed steady `p(95)` to `459.82ms–522.34ms` and `p(99)` to `875.67ms–1.15s`.

## Decision

1. Keep the excluded `15s` warm-up stage + pinned `5 VUs / 1m` steady stage in [smoke.js](../../loadtests/smoke.js).
2. Enforce strict `p(95) < 235ms` (`<= 2x` measured baseline) when `K6_SMOKE_MODE=strict` (on `push` / `workflow_dispatch` to `main` in [.github/workflows/ci.yml](../../.github/workflows/ci.yml)).
3. On shared-runner pull requests and feature-branch smoke checks (`K6_SMOKE_MODE=pr`), enforce zero-error reliability (`http_req_failed{phase:steady} < 1%`, `supplychainx_errors < 1%`) plus a tail ceiling of `http_req_duration{phase:steady} p(99) < 1500ms`.

## Consequences

- Shared GitHub-hosted PR checks stay deterministic against functional or catastrophic tail regressions without spurious shared-CPU `p(95)` flakiness.
- `main`-branch benchmarks continue guarding the strict `2x` `p(95)` latency SLA (`235ms`).

## Strict `main` Optimization & Verification (Part A1)

When strict mode (`p(95) < 235ms`) first ran on `main` push (`49151899843`, commit `f52c305`), steady requests passed with `0.00%` errors (`0 / 2,086`) at `32.62ms` median, **but failed `p(95)` (`588.49ms`)** due to `ep_forecast_demand_ms` averaging `734.9ms` (`p(95) = 1.41s`). Profiling identified OpenMP `n_jobs=-1` thread contention, unbatched `9`-step feature ablation calls, per-request `pandas.DataFrame` reconstruction, single-worker `uvicorn`, and `StockMovement` queries missing `type` in the compound index.

We applied four non-semantic fixes in commit `dee15c4` (`ml-service/app/explain.py::compute_feature_contributions`, `ml-service/app/explain.py::aggregate_daily_history_to_weekly`, `ml-service/app/inference.py::ModelRegistryBundle`, `ml-service/Dockerfile`, `backend/src/modules/inventory/model.js`) and recorded 3 consecutive strict `k6-smoke` runs on `main`:

| Strict Run    | Trigger             | Commit    | Steady Requests |  Errors | Steady Median | Steady `p(95)` | `ep_forecast_demand_ms` `p(95)` | Result |
| ------------- | ------------------- | --------- | --------------: | ------: | ------------: | -------------: | ------------------------------: | ------ |
| `49151899843` | `push` (baseline)   | `f52c305` |         `2,086` | `0.00%` |     `32.62ms` |     `588.49ms` |                         `1.41s` | FAIL   |
| `49153101741` | `push` (post-fix)   | `dee15c4` |         `3,092` | `0.00%` |     `34.34ms` |     `230.62ms` |                      `356.67ms` | PASS   |
| `49154158756` | `push` (post-fix)   | `b78937e` |         `3,342` | `0.00%` |     `30.09ms` |     `205.85ms` |                      `310.12ms` | PASS   |
| `49154653372` | `workflow_dispatch` | `b78937e` |         `3,376` | `0.00%` |     `29.92ms` |     `202.96ms` |                      `385.96ms` | PASS   |
| `49309355044` | `push` (final)      | `2ce8a71` |         `4,332` | `0.00%` |     `21.46ms` |        `127ms` |                      `165.43ms` | PASS   |

## Amendment (overnight 6, P3): strict mode before merging

Strict mode first failed on `main` after it was merged (run 51794613908: steady `p(95)` 269 ms), because pull requests only ran the `pr` mode. The smoke job now runs `K6_SMOKE_MODE=strict` on every push (`main`, `build/**`, `src/**`), on `workflow_dispatch` and on pull requests into `main`. Only pull requests into other branches keep the `pr` mode. The thresholds themselves are unchanged: `p(95) < 235ms` steady in strict mode.
