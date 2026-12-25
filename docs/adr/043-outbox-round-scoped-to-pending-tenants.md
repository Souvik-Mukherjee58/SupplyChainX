# ADR-043: Outbox Dispatch Round Scoped to Tenants with Pending Events

## Status

Accepted (overnight 2, finding G4). Amends the relay of P5 (overnight 1: tenant round-robin with per-tenant, index-backed queries).

## Context

The relay's round was: read the busy aggregates (DISPATCHED or DEAD_LETTER) across the whole collection; read each tenant's oldest pending event (tenant heads); query each of up to 25 tenants; interleave.

The G4 measurement ([summary](../evidence/sde3-code/G4-summary.md)) showed the tenant heads were already proportional to tenants with pending events (a `DISTINCT_SCAN`). The busy-aggregate lookup, however, read every tenant's in-flight and dead-lettered keys. Dead-lettered aggregates stay until replayed, so with 10,000 mostly idle tenants it read 2,002 keys per round to serve 5 tenants.

## Decision

The round reads the tenant heads first, then the busy aggregates **of those tenants only**: `status in (DISPATCHED, DEAD_LETTER)`, `orgId in <round's tenants>`, hinted to the existing `{ status, orgId, createdAt, _id }` index. Aggregate keys embed the org, so busy keys of other tenants never matched these tenants' events: the result is unchanged. A round with no pending events stops after the heads.

The queries are exposed for `explain()` (`backend/src/queues/outboxExplain.repository.js`), and the perf test asserts that a round's examined documents and keys do not grow with idle tenants.

## Alternatives considered

- **A per-tenant "has pending" collection or counter:** maintained on every outbox write and every status change. The heads aggregation already gives the same answer from the index.
- **Caching the busy set between rounds:** it would go stale exactly when events complete, delaying the next event of an aggregate.
- **Expiring dead-letter rows:** changes what the dead-letter queue keeps, for a cost that scoping removes anyway.

## Consequences

- A round's cost follows the number of tenants with pending events (at most one page of them), whatever the total number of tenants.
- The tenant-scope fitness allowlist loses its entry for the old cross-org `distinct`; the new query is org-scoped.

## Proof

- `backend/tests/perf/outbox-dispatch-scaling.test.js` at 10, 1,000 and 10,000 tenants ([before](../evidence/sde3-code/G4-before.txt): fails, busy keys 4, 202, 2,002; [after](../evidence/sde3-code/G4-after.txt): 4, 4, 4).
- The P5 fairness and ordering tests (`backend/tests/integration/outbox-fairness.test.js`, `outbox-ordering.test.js`) pass unchanged.

## Amendment (overnight-4 J5, audit-1 F3): blocked tenants do not take heads

A tenant whose PENDING events all wait behind a DISPATCHED or DEAD_LETTER event of their aggregate used to count as a head, and then contribute nothing to the round. With 25 or more such tenants older than a healthy one, the healthy tenant was never served. The heads aggregation now drops PENDING events that have a blocker (a `$lookup` on the `{ aggregateKey, status }` index, at most one row per event) before grouping. Nothing is stored: when the blocker completes (a DLQ replay marks it COMPLETED), the tenant counts again in the next round. Events keep their PENDING status, so the existing ordering and starvation tests pass unchanged. A stored PARKED status was tried and rejected because it would need an explicit release on every path that completes a dead letter.

Proof: `backend/tests/integration/audit/f3-blocked-tenants.test.js` ([before](../evidence/sde3-95/J5-F3-before.txt), [after](../evidence/sde3-95/J5-F3-after.txt)); `outbox-dispatch-scaling` perf test still passes.

## Amendment (overnight-4 J6, audit-2 G6): blockers checked per aggregate; anomaly dead letters do not park

The F3 heads query ran its blocker `$lookup` once per PENDING event, so a backlog in one aggregate multiplied the cost of every poll. It now groups pending events by `(orgId, aggregateKey)` first and looks up blockers once per group (unkeyed events share one group per tenant). With 300 pending events behind one dead letter, the lookup examines a handful of keys instead of 600.

A long ML outage dead-letters anomaly checks, and each dead letter used to park every later anomaly check of its stock position until someone replayed it by hand. Anomaly-check events are now emitted with `parkOnDeadLetter: false`. A live (DISPATCHED) check still runs them one at a time, in order, as the existing tests require, but a dead-lettered one blocks nothing. Other events (the reorder, generic jobs) still park behind their dead letter.

Proof: `backend/tests/integration/audit2/g6-outbox-backlog.test.js` ([before](../evidence/sde3-95/J6-G6-before.txt), [after](../evidence/sde3-95/J6-G6-after.txt)); the `outbox-dispatch-scaling` perf test still passes.

## Amendment (overnight-5 L4, audit-3 L5): what a round costs, stated exactly

The Consequences above say a round's cost follows the number of tenants with pending events. That holds for the per-tenant reads, which are bounded by the page size. The tenant-heads step scans the PENDING events (through the `{ status, orgId, createdAt, _id }` index) and groups them per aggregate before its blocker lookup (G6), so it grows with the pending backlog, not with the page. That is accepted: the backlog is what the relay must drain, and the scan reads index keys plus one document per pending event. What was missing, and is fixed, is a guard against overlap: the poller now skips a tick while the previous round is still running, so a slow round never runs twice at once (`backend/tests/integration/closeout/l5a-poller-overlap.test.js`).
