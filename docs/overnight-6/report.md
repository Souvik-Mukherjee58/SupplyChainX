# Overnight 6: report (branch `build/perf-dashboard-cache`)

Branched from `origin/main` at `9bd41b6`. Every change is on `build/perf-dashboard-cache`. Nothing was pushed elsewhere, no PR was opened, nothing was deployed, and no test, threshold or budget was loosened: strict k6 is still steady `p(95) < 235 ms`.

- Decisions: [decisions.md](decisions.md)
- New ADR: [ADR-052](../adr/052-dashboard-served-stale-while-revalidating.md)
- Amended ADR: [ADR-016](../adr/016-k6-smoke-latency-budget.md)
- Evidence: `docs/evidence/perf-dashboard-cache/`

## Before

| Source                                                      | Steady p95 | `ep_dashboard_summary_ms` p95 (median) | `ep_stock_movement_ms` p95 | Dashboard served from cache |
| ----------------------------------------------------------- | ---------: | -------------------------------------: | -------------------------: | --------------------------: |
| Brief: run 51794613908 (main after PR #8)                   |     269 ms |                        336 ms (151 ms) |                     231 ms |                           — |
| CI 51798285818, strict, `ef6bcc2` (old read path + counter) |  268.53 ms |                  335.37 ms (155.22 ms) |                  179.59 ms |        not printed (see D5) |
| Benchmark 51801431077 on `ef6bcc2` (old read path)          |  443.05 ms |                  569.21 ms (297.55 ms) |                  107.62 ms |        **52 of 692 (7.5%)** |

The old path served 640 of 692 summaries by aggregating. Every write dropped the cache, and F36 refused to store a summary computed across a write.

## What changed

- **P1, dashboard cache (ADR-052):**
  - The fresh cache and F36's rule are kept (D3). The re-check after storing closes a check-then-set race, and invalidation moves the marker before deleting.
  - Every computed summary is also kept as the last-known summary, stamped with its start time. A Lua compare-and-set lets only a later-started summary replace it.
  - Under writes, the last-known summary is served while it started at most **5 s** ago (D2). One caller per org and months window recomputes it, enforced by a Redis lock shared by every replica, and waits up to 50 ms for the result (D4).
  - A last-known summary older than 5 s is never served.
  - New metric: `supplychainx_dashboard_summary_total{source}` (`fresh`, `stale`, `computed`).
  - Aggregation plan: unchanged. Once the cache works, the aggregation runs about once per recompute instead of on almost every request, so it no longer drives the latency. Its query (the `$lookup` on `_id`, ADR-010) was already tuned in A8.
- **P2, stock movements:** a new histogram `supplychainx_row_queue_wait_seconds` shows no row contention, so the movement path is unchanged (D6).
- **P3, CI:** the k6 smoke job runs strict on every push and on pull requests into `main`; only pull requests into other branches keep the `pr` mode (D1, ADR-016 amendment).
  - After the smoke run, the job prints the dashboard, row-queue and transaction metrics, using the metrics token.
  - `benchmark-k6.yml` can benchmark a given commit (`checkout_ref`) and prints the same metrics.

## After: strict k6 on this branch

| Run                   | Commit    | Mode                | Steady p95 | `ep_dashboard_summary_ms` p95 (median) | `ep_stock_movement_ms` p95 | Steady errors | Served from cache (fresh + stale)       | Result |
| --------------------- | --------- | ------------------- | ---------: | -------------------------------------: | -------------------------: | ------------: | --------------------------------------- | ------ |
| CI 51799383568        | `42fa598` | strict              |   70.98 ms |                     57.33 ms (7.11 ms) |                   79.08 ms |    0 of 5,370 | not printed (token fix came next)       | PASS   |
| CI 51801089468        | `3a363e7` | strict              |   93.78 ms |                     61.01 ms (9.93 ms) |                   81.09 ms |    0 of 4,572 | 1,547 of 1,549 (60 fresh, 1,487 stale)  | PASS   |
| CI 51801238036        | `4b90d37` | strict              |    59.6 ms |                     56.52 ms (6.51 ms) |                   55.23 ms |    0 of 5,737 | 1,934 of 1,936 (177 fresh, 1,757 stale) | PASS   |
| Benchmark 51801447576 | `4b90d37` | strict (not gating) |   63.14 ms |                     57.47 ms (7.43 ms) |                    58.4 ms |    0 of 5,552 | 1,870 of 1,872 (161 fresh, 1,709 stale) | PASS   |

**Hit rate:** 7.5% before; about 99.9% after. In each after run, only 2 summaries were computed for the request: the cold start, before any last-known summary existed. Background recomputations are not counted as served.

All three CI runs passed every job, including `backend-redis-integration`, which runs the new real-Redis test of the compare-and-set and the lock, and `k6-smoke` in strict mode. The k6 numbers are extracted in `k6-run1.txt`, `k6-run2.txt`, `k6-run3.txt`, `bench-before.txt`, `bench-after.txt` and `ci-51798285818-k6-before.txt`.

## P2: stock movement

In runs 2 and 3 and the after benchmark:

- 773 of 777, 956 of 970 and 936 of 939 movements waited at most 1 ms in their row's queue. The total wait was 0.08 s, 0.11 s and 0.05 s.
- Every transaction committed on its first attempt.

The smoke test's movements do not contend on one balance row, and the queue is held only for the movement's own transaction, so nothing was changed (D6). Movement p95 fell from 179.6 ms to 55–81 ms once the dashboard stopped aggregating on almost every request.

## Tests

- New, each committed before its fix, with failing and passing output in the evidence folder:
  - `tests/integration/perf/dashboard-cache-metrics.test.js`
  - `tests/integration/perf/dashboard-swr.test.js`, 7 cases:
    - served stale and recomputed once under concurrent reads;
    - ready within the wait budget;
    - never older than 5 s;
    - a failed recomputation frees the lock;
    - a write during a recomputation keeps its result out of the fresh cache;
    - a write between the generation check and the write-back;
    - a stale write-back never replaces a newer summary.
  - `tests/integration-redis/dashboard-last-known.test.js`: real Redis 7; compare-and-set order, lock ownership, two API clients under a write.
  - `tests/integration/perf/row-queue-wait.test.js`
- Local runs: backend 1114 tests, 96.98% lines; every static gate passes.
- **Existing tests changed: none.** The F36, `service-guards` and `perf-optimization.b3` dashboard tests pass unchanged.

## Decisions made without the owner

D1–D6 in [decisions.md](decisions.md):

- **D1:** where strict k6 runs.
- **D2:** the 5 s bound.
- **D3:** the fresh cache is kept.
- **D4:** the 50 ms wait and 3 s lock.
- **D5:** how the before hit rate was measured.
- **D6:** no change to the movement path.

## Left open

- **Lost invalidation:** if Redis fails while a write drops the fresh cache, that entry can outlive the 5 s bound until its 15 s TTL. This failure mode predates this change and is unchanged (ADR-052).
- **Background recomputations are not counted:** the metric counts summaries served, not aggregations run. Under steady writes, one recomputation per org and window runs at a time, back to back.
- **First CI runs printed no metrics:** the hit rate for CI runs 51798285818 and 51799383568 was not printed, because the metrics step lacked the token. The before hit rate comes from the benchmark workflow on the same old commit (D5).
- **Before-benchmark latencies are higher than the CI run on the same commit** (443 ms against 268.5 ms). The benchmark job also runs a profiling script before k6, and its runner differs. The hit rate, not the latency, is what that run was used for.
