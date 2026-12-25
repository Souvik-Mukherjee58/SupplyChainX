# ADR-050: Hot Rows Locked First, Queued In-Process, Every Retry Inside the Budget

## Status

Accepted (overnight 4, item J2). Amends ADR-049: the transaction budget now bounds write-conflict retries too.

## Context

The concurrency suite sends 200 concurrent stock movements to one product in one warehouse. All of them update the same `InventoryBalance` row inside a MongoDB transaction ([before](../evidence/sde3-95/J2-before.json)):

|                          | Before          |
| ------------------------ | --------------- |
| p50 latency              | 10.6 s          |
| p95 latency              | 14.4 s          |
| max latency              | 16.0 s          |
| attempts per transaction | mostly 20 to 50 |

Write-conflict retries were capped at 500 attempts but not bounded by time.

In a multi-document transaction, any two concurrent writers of one document conflict, whatever the update operator: `$inc` conflicts as much as `$set`. So `$inc` alone does not make conflicts rare. What made them expensive:

1. **Stale snapshots.** Each attempt read the product and warehouse first, which starts the transaction's snapshot, and only then wrote the balance. Any commit to the row in between was a conflict, found after that work.
2. **Losers back off.** MongoDB does not queue conflicting transactional writes: the loser gets an error and backs off, up to 250 ms. The row sits idle between commits. Shortening the backoff made things worse (16 of 200 committed in 9 s): 200 clients retrying every few milliseconds slow the holder.

## Decision

- **Lock first, with one atomic write.** The first statement of a movement's transaction is `findOneAndUpdate` on the balance with `$inc: { revision: 1 }` (upsert). It takes the row's write lock and returns its current state, so the snapshot starts at the lock and is never older than the last commit. A failed attempt costs one write. A balance upserted for a product or warehouse that turns out not to exist is rolled back with the transaction.
- **Guarded final write.** The valuation is computed from the locked state by the domain's `Money` and `Quantity` code, which stays the single place for rounding. It is written with `updateOne({ _id, orgId, revision })`; a miss throws. A negative quantity is refused by the movement's INSUFFICIENT_STOCK check and, behind it, the schema's `min: 0` (update validators run). (Until overnight 5 the filter also carried `quantity: { $gte: 0 }`; it tested the stored value, not the new one, so it guarded nothing and was removed.)
- **Queue per row in the process.** `inventoryService.recordMovement` holds an in-process FIFO lock per balance row (`utils/keyedLock.js`) around its transaction; a transfer takes both rows, in sorted order. Movements on one row from one API instance wait their turn instead of colliding. Across instances, conflicts still happen and are retried.
- **One budget for everything** (9 s, `TRANSACTION_BUDGET_MS`).
  - **Shared:** the wait for the row lock and the transaction share the budget.
  - **Conflicts:** every retry in `withTransaction`, write conflicts included, must start inside the budget.
  - **Out of budget:** a request still waiting or retrying at the end of the budget gets `503 SERVICE_UNAVAILABLE` with `Retry-After: 1`. The reason is `transaction_budget_exhausted` or `row_queue_timeout`.
  - **Attempt cap:** the 500-attempt cap remains only as a safety net.
- **Metric.** `supplychainx_transaction_attempts{outcome}` records attempts per transaction (`committed`, `failed`, `budget_exhausted`).

## Alternatives considered

- **Valuation in an aggregation-pipeline update** (`$inc` plus computed average cost, no read): it re-implements BigInt half-up rounding with `$round` (half-to-even) on doubles, and it would not remove the conflicts anyway.
- **Shorter or decorrelated backoff only:** measured, worse (16 and 23 of 200 committed within the budget).
- **A distributed lock in Redis:** a second system in the write path of every movement, with its own failure modes, to solve contention that the measurement shows is per instance.

## Consequences

- With the same 200 movements ([after](../evidence/sde3-95/J2-after.json)):

  |                          | After |
  | ------------------------ | ----- |
  | p50 latency              | 2.4 s |
  | p95 latency              | 3.9 s |
  | max latency              | 4.0 s |
  | attempts per transaction | 1     |

  All 200 commit, and the final balance is exact.

- No request waits longer than the budget; past it, the client gets a retryable 503.
- With several API instances under extreme contention on one row, some requests may receive that 503 instead of waiting.

## Proof

- `backend/tests/perf/hot-row-contention.test.js`: 200 concurrent movements, max latency under the budget, exact balance.
- `backend/tests/unit/transaction-budget.test.js`: endless write conflicts end with a 503 near the budget.
- `backend/tests/unit/keyed-lock.test.js`: FIFO, parallel keys, timeout, sorted acquisition.
- The concurrency suite passes unchanged.

## Amendment (overnight-5 L5): what the per-row queue does and does not do

The per-row queue (`utils/keyedLock.js`) is an in-memory lock **per process**. It only reduces contention: movements on one row that reach the same API instance wait in line instead of colliding and retrying. It gives no guarantee across instances, workers or restarts, and nothing depends on it for correctness. Correctness comes from the database: the first write of each movement's transaction takes MongoDB's write lock on the balance row (`$inc: { revision: 1 }`), the final write is conditional on that revision, and conflicting transactions are aborted and retried by `withTransaction` within the budget. With the queue removed, results would be the same, only with more retries.
