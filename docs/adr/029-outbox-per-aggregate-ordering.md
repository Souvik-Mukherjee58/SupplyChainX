# ADR-029: Outbox Events Run One at a Time per Aggregate

## Status

Accepted. Extends [ADR-005](005-outbox-and-queues.md).

## Context

The relay (`dispatchOutboxEvents`) enqueued every PENDING outbox event it found, and the BullMQ worker runs five jobs at once with retry backoff. Two events about the same stock position could therefore run concurrently or out of order: a stock movement writes an anomaly check and, below the reorder point, a low-stock event for the same product and warehouse. A later event could also overtake an earlier one that was backing off, or that had been dead-lettered.

## Decision

1. `OutboxEvent` gains `aggregateKey` (`backend/src/queues/models.js`). Stock movements set it to `inventory:<org>:<product>:<warehouse>` (`backend/src/modules/inventory/movementHelpers.js`). A null key means the event is ordered against nothing.
2. `backend/src/queues/outboxDispatcher.js::dispatchOutboxEvents` releases at most one event per aggregate per poll, oldest first. It skips any aggregate that already has an event DISPATCHED (in flight, including while BullMQ retries it) or DEAD_LETTER (`backend/src/queues/repository.js::queueRepository`, `findBusyAggregateKeys`).
3. A dead-lettered event parks only its own aggregate; other aggregates keep flowing. Replaying the DLQ record marks the original outbox row COMPLETED (`backend/src/modules/dlq/service.js`), which releases the next event.
4. The worker marks the outbox row COMPLETED in the same transaction as the job's work, so a finished event always releases its aggregate.

## Proof

- `backend/tests/integration/outbox-ordering.test.js` covers: one-at-a-time oldest-first dispatch, independence of different and unkeyed aggregates, DLQ parking and release on replay, enqueue failure leaving the event PENDING with its error, and stock movements tagging both events with the same aggregate. Against the previous relay, four of these failed ([before](../evidence/phase3/outbox-ordering-before-fix.txt)).
- `backend/tests/integration/dlq-and-workflows.test.js` (A2): after a crash mid-publish, the relay delivers all three events of the aggregate in creation order, and the low-stock event exactly once.
- `backend/tests/integration-redis/two-workers.test.js` (real Redis): two workers on one queue, each job enqueued twice under different ids, give 30 side effects for 30 jobs and never a duplicate. Poison jobs (an unknown type, a malformed payload) are dead-lettered after their retries without blocking a healthy job.

## Consequences

Throughput per aggregate is one event at a time, which is the point. A DISPATCHED event whose BullMQ job is lost outside the normal failure path (for example, Redis data loss) parks its aggregate until an operator completes or replays it. Before this change such an event was silently lost.
