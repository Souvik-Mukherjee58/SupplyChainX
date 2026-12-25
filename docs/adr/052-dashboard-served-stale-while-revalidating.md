# ADR-052: Dashboard summary served stale-while-revalidating, at most 5 seconds old

## Status

Accepted (overnight 6, P1). Amends the dashboard cache of ADR-010 and audit-1 F36.

## Context

Every write drops the org's cached dashboard summary, and F36 refuses to cache a summary computed across a write. In the k6 smoke test, writes run at about 13 per second, and a summary takes about 150 ms to compute. As a result, almost every dashboard request computed its own summary. `ep_dashboard_summary_ms` reached p95 336 ms (median 151 ms), and the steady p95 of 269 ms failed the strict 235 ms budget (run 51794613908).

## Decision

1. **The fresh cache stays as it was.** A write drops it, and a summary computed across a write is not stored. That check is now race-free without Lua:
   - an invalidation moves the generation marker before deleting the entry;
   - a write-back re-reads the marker after storing, and takes the entry back if the marker moved.

2. **Every computed summary is also kept as the last-known summary** (`lastKnown.js`, key `scx:dash-last:<org>`), stamped with the time its computation started.
   - A Lua compare-and-set stores it only if no summary that started at the same time or later is stored.
   - So a stale write-back never replaces a newer summary.

3. **A read that finds the fresh cache empty serves the last-known summary, if it started computing at most 5 seconds ago.** Meanwhile, exactly one caller per org and months window recomputes it:
   - "One caller" is enforced by a Redis lock (`SET NX PX 3000`) shared by every replica, released only by its holder.
   - The holder waits up to 50 ms for the new summary and serves it if it is ready; otherwise it serves the last-known summary.
   - The recomputation carries on in the background. If it fails, the last-known summary is served and the lock is freed.

4. **A last-known summary older than 5 seconds is never served.** In that case, or with no Redis, the summary is computed for the request, as before.

5. **Metrics:**
   - `supplychainx_dashboard_summary_total{source}` counts each summary served: `fresh`, `stale` or `computed`.
   - The k6 job prints it after the smoke run.

## Maximum staleness: 5 seconds

A served summary reflects every write committed more than 5 seconds before it is served. A summary is only served if its computation started at most 5 seconds ago, and its reads begin after that start.

Why 5 seconds:

- The dashboard shows totals and monthly spend, not a ledger. A few seconds' lag is invisible next to the rate at which people read it.
- 5 seconds is about 30 times the computation time, so under load the background recomputation always renews the summary well inside the bound.
- The bound is still short enough that a user who records a movement sees it on the dashboard by their next refresh.

The fresh cache has no age limit of its own, because every write drops it. Like before, if an invalidation itself fails (Redis errors on the delete), the fresh entry's 15 s TTL is what bounds it. That failure mode is unchanged by this ADR.

## Consequences

- Under steady writes, dashboard requests read two Redis hash fields and attempt one `SET NX` instead of aggregating. At most one aggregation per org and window runs at a time across replicas, which also takes load off MongoDB.
- With no writes, nothing changes: the fresh cache serves exact summaries.
- F36's guarantee now reads: never older than 5 seconds, and never replaced by an older computation. The original F36 tests still pass unchanged. The new ones, in `tests/integration/perf/dashboard-swr.test.js` and `tests/integration-redis/dashboard-last-known.test.js`, cover:
  - concurrent writes during a recomputation;
  - the bound;
  - out-of-order write-backs;
  - the lock across two Redis clients.
