# Multi-tenant ramp: where the API breaks

Phase 5 of the overnight run. This records a measurement; it is not a gate. The strict CI gate is unchanged (`loadtests/smoke.js`, p95 under 235 ms).

## Setup

- **Script:** `loadtests/multitenant.js`. It creates 10 tenants, each with a warehouse and a stocked product. Each iteration picks a tenant, lists stock balances, records a one-unit issue (which writes outbox events), and loads the dashboard: three requests. The arrival rate rises in 30-second steps. Each step is a separate scenario, so p95, p99, errors and dropped iterations are reported per step.
- **SLO** ([slo.md](../slo.md), rate-based profile): p95 under 400 ms, p99 under 800 ms, errors under 1%, no dropped iterations.
- **Target:** the disposable e2e server (`backend/tests/e2e-server.js`): one Node process, an in-memory MongoDB replica set, outbox events run inline in the API process, no Redis, ML unreachable. The Compose stack was not used: it was not running, and starting it would have created or reused its data volumes.
- **Machine:** one laptop (AMD Ryzen 7 8840HS, 16 threads, 31 GB), with k6 (`grafana/k6:0.55.0` in Docker) on the same machine.

Command (from the repo root, with the e2e server on port 4300):

```bash
docker run --rm -v "$PWD/loadtests:/scripts:ro" grafana/k6:0.55.0 run \
  -e API_BASE_URL=http://host.docker.internal:4300/api/v1 \
  -e TENANTS=10 -e STEPS=30,40,45,50,55 -e STEP_SECONDS=30 /scripts/multitenant.js
```

## Result

Fresh server, steps 30 to 55 iterations/s ([output](../evidence/sde3/P5-k6-ramp-3-fresh-30-to-55.txt)):

| Iterations/s | Requests/s | p95    | p99    | Errors | Dropped iterations | SLO      |
| ------------ | ---------- | ------ | ------ | ------ | ------------------ | -------- |
| 30           | 90         | 48 ms  | 140 ms | 0%     | 0                  | met      |
| 40           | 120        | 60 ms  | 156 ms | 0%     | 0                  | met      |
| 45           | 135        | 20.2 s | 40.9 s | 0%     | 686                | breached |
| 50           | 150        | 29.0 s | 47.9 s | 3.5%   | 1114               | breached |
| 55           | 165        | 46.7 s | 51.9 s | 0%     | 1272               | breached |

**Breaking point: between 40 and 45 iterations/s (120 to 135 requests/s) on this setup.** The failure is a cliff, not a slope. At 40/s p95 is 60 ms; at 45/s requests queue and p95 reaches 20 s. A first run on a fresh server (5 to 80 iterations/s, [output](../evidence/sde3/P5-k6-ramp-1-fresh-5-to-80.txt)) met the SLO up to 40/s and collapsed at 80/s. A run started right after that collapse failed from 45/s on ([output](../evidence/sde3/P5-k6-ramp-2-after-collapse.txt)): after a collapse the server took time to drain its queue.

## What this does and does not say

- It is a single process with the database and the load generator on the same machine. It says where this code saturates one process here; it is not a capacity figure for a deployment. The cause of the cliff (event loop, the in-memory database, or the dashboard query, which reads every balance of a tenant) was not profiled overnight.
- The outbox ran inline here, so the relay's fairness change is not what this ramp measures. Fairness is proven by `backend/tests/integration/outbox-fairness.test.js` on the real MongoDB replica set: one tenant with a 500-event backlog no longer delays another tenant's single event. Each poll's queries are index-backed and examine at most one page of documents (below).

## Relay query plan

The relay (`findDispatchableOutbox` in `backend/src/queues/repository.js`) now runs, per poll:

1. `distinct('aggregateKey')` over DISPATCHED and DEAD_LETTER rows (busy aggregates; unchanged).
2. **Tenant heads:** an aggregation on `{ status: 'PENDING' }` sorted by `{ status, orgId, createdAt }`, grouped by tenant with the first `createdAt`, at most one page of tenants. Backed by the index `{ status: 1, orgId: 1, createdAt: 1, _id: 1 }`. The test asserts an `IXSCAN` or `DISTINCT_SCAN` and no `COLLSCAN`.
3. **Per tenant,** in parallel: `find({ status: 'PENDING', orgId, aggregateKey: { $nin: busy } })`, sorted by `createdAt, _id`, limited to one page, hinted to the same index. The test asserts an `IXSCAN`, no `COLLSCAN`, at most 25 documents and 26 keys examined for a tenant with 500 pending events.

The page is then filled round-robin across tenants, oldest head first, one event per aggregate.

Remaining cost: step 2 reads one index entry per pending event, because the group must see every tenant. Step 3 can scan past events of busy aggregates. Both are index-only or bounded per tenant, but a very large number of tenants with pending events would make step 2 grow.
