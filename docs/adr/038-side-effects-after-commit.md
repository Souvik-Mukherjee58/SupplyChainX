# ADR-038: Worker Side Effects Run Outside the Transaction

## Status

Accepted (overnight SDE-3 run, finding B2). Extends the idempotent consumer of [ADR-029](029-outbox-per-aggregate-ordering.md)'s worker path; adds no queue, collection or dependency.

## Context

A worker job ran its whole handler inside `withTransaction`, including:

- the ML calls (demand forecast for a reorder, anomaly score for a movement);
- the Redis publish of the real-time notification.

`withTransaction` retries the callback on transient errors (write conflicts, failover), up to 25 times. Each retry repeated the ML calls and the publish. A publish that succeeded in an attempt that then rolled back announced data that did not exist. A publish that failed aborted the transaction, so the business change was lost over a notification. The DLQ replay also scored and forecast inside its transaction. The regression test showed all three ([before](../evidence/sde3/B2-before.txt)): two ML calls and two publishes for one transient retry, data lost when the publish failed, and publishes from a rolled-back transaction.

## Decision

1. **Three steps per workflow handler.** `prepare` runs once before the transaction and makes the external calls; `run` does database work only, inside the transaction; `afterCommit` performs side effects once the transaction has committed. Plain function handlers still work (they are `run` only).
2. **`executeIdempotently` gains `prepare`.** It runs after the ledger check (a job already processed is not prepared again) and before the transaction, so transient retries reuse the prepared result.
3. **The after-commit step is recorded in the existing ledger.** `ProcessedJob.postCommit` is written as `PENDING` in the job's transaction when the job has an after-commit step, and set to `DONE` once the step succeeds. If the step fails, the error is logged (`Side effect after commit failed ...`) and counted (`supplychainx_post_commit_failures_total{job_name}`), and the job fails. BullMQ redelivers it; the ledger check finds the committed job and runs only the pending step. Rows written before this change have `postCommit: null` and are never replayed.
4. **Stable identity.** A retried publish carries the same notification document (same `_id`), so a client that already received it can ignore the repeat. Delivery is at least once, never before commit.
5. The inline outbox runner and the DLQ replay use the same split: they prepare outside the transaction and write inside it.

## Alternatives considered

- **A `notification.publish` outbox event per notification.** Durable and reuses the outbox, but in single-process mode (the e2e server) nothing would dispatch those events, so they would sit PENDING and trip the outbox-lag alert. It also adds a dispatch hop to every notification.
- **Publish after commit with no record.** Simple, but a failed publish, or a crash between commit and publish, would lose the notification for good, because the redelivery is deduplicated.
- **Keep ML calls inside the transaction with a shorter timeout.** Still repeats calls on retry and holds a transaction open across a network call.

## Consequences

- One ML call per job, however often the transaction retries; a transaction never waits on the network.
- The forecast is computed from data read just before the transaction. If suppliers change in that window, the horizon in the draft's notes reflects the earlier read.
- Notifications are published at least once and only after commit.
- The DLQ replay endpoint still does not publish a real-time notification for the replayed job (unchanged from before); the notification row is created and appears on the next list or catch-up.

## Proof

`backend/tests/integration/side-effects-after-commit.test.js` on the real MongoDB replica set ([before](../evidence/sde3/B2-before.txt), [after](../evidence/sde3/B2-after.txt)):

- a forced transient retry calls ML once per job and publishes once per notification;
- a publish that fails after commit keeps the requisition, logs and counts the failure, and the redelivery publishes once without redoing the work; a further redelivery publishes nothing;
- a rolled-back transaction creates nothing and publishes nothing.
