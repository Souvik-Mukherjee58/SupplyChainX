# Overnight 6: decisions made without the owner

## D1. P3: where strict k6 runs

The brief asks for strict k6 on pull requests into `main` and for strict k6 to pass on this branch. A branch can only be verified without a pull request (which the brief forbids opening) if pushes run strict too. The smoke job therefore runs strict on every push, on `workflow_dispatch` and on pull requests into `main`; only pull requests into other branches keep the `pr` mode (ADR-016 amendment). The `pr` mode stays in `loadtests/smoke.js` for those.

## D2. P1: the maximum staleness is 5 seconds

A served dashboard summary started computing at most 5 seconds ago, so it reflects every write committed earlier than that. The reasoning is in ADR-052: about 30 times the computation time, invisible for totals and monthly spend, and short enough that a user sees their own movement by their next refresh.

## D3. P1: the fresh cache and F36's rule are kept

The brief allowed replacing invalidate-on-write entirely. Instead, writes still drop the fresh cache, and F36's rule still keeps a summary computed across a write out of it. The last-known summary is a second entry next to it. This keeps exact summaries when an org is idle, keeps every existing test unchanged (F36, `service-guards`, `perf-optimization.b3`), and limits the staleness to busy orgs.

## D4. P1: the recomputing caller waits up to 50 ms

The caller that takes the recompute lock waits up to 50 ms for the new summary before serving the last-known one. A fast aggregation (a small org, or a quiet database) is therefore served fresh, and a slow one never holds the request for more than 50 ms. The lock lasts 3 s, much longer than a summary takes under load, and is released only by its holder (Lua compare-and-delete).

## D5. P1: how the "before" hit rate was measured

The first CI run on this branch (51798285818) measured the old read path's latency, but its metrics step printed nothing: the compose API runs in production mode, so `/metrics` needs the metrics token. A revert commit could not measure the old path either, because the k6 job runs only after the backend tests pass. So `benchmark-k6.yml` gained a `checkout_ref` input. The same workflow then ran on `ef6bcc2` (old read path, with the counter) and on `4b90d37` (new read path): runs 51801431077 and 51801447576.

## D6. P2: no change to the movement path

The smoke test's movements do not contend on balance rows: 99.5% waited at most 1 ms in their row's queue, and every transaction committed on its first attempt (runs 2 and 3, and the after benchmark). The J2 queue is held only for the movement's own transaction, and MongoDB holds the row's write lock until commit anyway, so there is no inefficiency to fix. Movement p95 fell from 179.6 ms to 55–81 ms once the dashboard stopped aggregating on almost every request, which points to database load from those aggregations as the cause.
