# G4 summary: outbox dispatch round vs number of tenants

Measured by `backend/tests/perf/outbox-dispatch-scaling.test.js`, run without coverage instrumentation against the in-memory MongoDB replica set, on one laptop. Each size has 5 busy tenants with 500 pending events each. Every other tenant is idle, with history only: 2 completed events, and every tenth also 1 dead-lettered aggregate. A round is `findDispatchableOutbox(25)`; latency is the median of 15 rounds. Keys and documents examined come from `explain('executionStats')` of each query ([before](G4-before.txt), [after](G4-after.txt)).

| Tenants | Outbox rows | Round p50 before (ms) | Round p50 after (ms) | Busy-aggregate keys before | after | Tenant-head keys before | after | Per-tenant docs before | after |
| ------- | ----------- | --------------------- | -------------------- | -------------------------- | ----- | ----------------------- | ----- | ---------------------- | ----- |
| 10      | 2,521       | 6.53                  | 11.63                | 4                          | 4     | 10                      | 10    | 50                     | 50    |
| 1,000   | 4,600       | 6.23                  | 9.11                 | 202                        | 4     | 10                      | 10    | 50                     | 50    |
| 10,000  | 23,500      | 10.45                 | 6.19                 | 2002                       | 4     | 10                      | 10    | 50                     | 50    |

**What grew with tenants:** not the tenant heads. That aggregation already used a `DISTINCT_SCAN` over the pending events (10 keys for 5 busy tenants at every size). The growth was the busy-aggregate lookup: it read every DISPATCHED and DEAD_LETTER aggregate key in the collection, and idle tenants' dead-lettered aggregates accumulate, so it rose from 4 to 2,002 keys.

**After:** the lookup is limited to the tenants the round serves, and reads 4 keys at every size. A round's work now depends only on the tenants with pending events.

**Latency:** the round latencies are noisy at this scale; the first size in each run includes process warm-up. The examined-keys counts are the reliable measure. At 10,000 tenants the round went from 10.45 ms to 6.19 ms.
