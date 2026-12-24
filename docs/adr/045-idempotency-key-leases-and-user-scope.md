# ADR-045: Idempotency-Key Leases and Per-User Scope

## Status

Accepted (overnight 3, item H2; audit A11). Amends the Idempotency-Key middleware (`backend/src/middleware/idempotencyKey.js`).

## Context

A request with an `Idempotency-Key` took the key as `IN_PROGRESS` and settled it when it answered: `COMPLETED` with the response, or deleted on failure. Two problems:

- **A crash left the key stuck.** If the process died mid-request, nothing settled the record, and every retry got `409 IDEMPOTENCY_IN_PROGRESS` until the record's 24-hour TTL.
- **Keys were per org.** The unique index was `{ orgId, key, method, path }`, so two users of one org who happened to use the same key collided. The second user got the first user's stored response replayed when the bodies matched, or a 422 when they did not ([before](../evidence/sde3-9b/H2-before.txt)).

## Decision

- **Lease.** `IN_PROGRESS` records carry `leaseToken` (random UUID) and `leaseExpiresAt`. The lease is 120 s, four times the server's 30 s request timeout (`server.requestTimeout`) and well above the longest normal request.
  - **Before the lease ends:** a retry gets 409 with `Retry-After` set to the seconds left.
  - **After it ends:** a retry takes the key over with a compare-and-swap on the old lease token (`findOneAndUpdate` filtered by `_id`, `IN_PROGRESS`, the old token and an expired lease). Of concurrent takeovers exactly one gets the new lease; the others get 409.
- **Fenced settling.** Completing or releasing a key matches the request's own lease token. A request that was presumed crashed and wakes up after a takeover cannot overwrite the new holder's record.
- **Per user.** Records store `userId`, and the unique index is `{ orgId, userId, key, method, path }`. A reused key with a different request is still `422 IDEMPOTENCY_KEY_CONFLICT` ("already used with a different request payload").
- **Migration.** On every API start, `idempotencyStore.dropLegacyIndex()` drops the old org-wide unique index. It ignores "index not found", so it is safe on every start and from several instances. The request hash keeps its old formula. A record written before this change (no `userId`) is still found for any user of its org until it expires, so retries of pre-deploy requests replay rather than run again. A record with no lease fields holds its key for a lease counted from its creation.

## Alternatives considered

- **Encode the user in the stored key** (`userId:key`) and keep the old index: no index change. But records found by raw key elsewhere (an existing test, and operators reading the collection) would change meaning, and a legacy fallback lookup by raw key needs care so that a crafted key cannot match another user's record.
- **A shorter TTL instead of a lease:** frees crashed keys only after the TTL, and the TTL also bounds how long completed responses replay.
- **Heartbeats extending the lease while a request runs:** a timer per request, for requests that end in seconds. A fixed lease well above the request timeout is simpler.

## Consequences

- A key stuck by a crash is free 120 s after the crash instead of 24 h.
- There is a residual risk: a request still genuinely running past 120 s could run twice if retried. The server's 30 s request timeout and the lease's 4× margin make that a misconfiguration, not normal operation. Fencing keeps the stored record consistent either way.
- Users of one org no longer share keys. Clients that relied on one user replaying another's request (none in this codebase) would now run it once per user.

## Proof

- `backend/tests/integration/idempotency-lease.test.js`:
  - crash simulation: a retry before the lease ends gets 409 with Retry-After; a retry after it runs once, then replays;
  - concurrent takeover: one 201, one 409;
  - cross-user isolation;
  - a different body is a 422;
  - a pre-change record still replays.
- `backend/tests/integration/idempotency-store.test.js`: fencing, no takeover of a live lease, lease from creation for old records, and the index migration.
- `backend/tests/integration/edge-behaviours.test.js` (unchanged) still passes.
