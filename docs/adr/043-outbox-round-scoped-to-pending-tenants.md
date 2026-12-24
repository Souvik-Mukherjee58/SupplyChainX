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
