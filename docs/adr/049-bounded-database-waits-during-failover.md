# ADR-049: Bounded Database Waits During a Failover

## Status

Accepted (overnight 3, item H6). Amended by [ADR-050](050-hot-rows-lock-first-and-queue.md) (overnight 4, J2): the budget now bounds write-conflict retries too, and a spent budget is a retryable 503. Amends the connection settings (`backend/src/config/db.js`) and the transaction helper (`backend/src/utils/transactions.js`).

## Context

The chaos drill steps down the MongoDB primary and sends 80 requests during the election. It expects each one to answer 200, 201 or a retryable 503 within the client's 10 s timeout. Three CI runs failed this check, each with one request that got no answer at all (curl `000`).

- **Reads** waited for a primary for up to the driver's default `serverSelectionTimeoutMS`, 30 s.
- **Writes** run in `withTransaction`, which called the driver's `session.withTransaction`. That retries transient errors, and server-selection errors inside a transaction are labelled transient, for up to 120 s. Our own loop added up to 25 more attempts around it.

A request issued at the moment of the step-down could outlive any client timeout.

## Decision

- **Server selection: 5 s.** A read or write that cannot find a usable server fails after 5 s with `MongoServerSelectionError`, mapped to `503 SERVICE_UNAVAILABLE` with `Retry-After: 1`. A single-node election normally finishes sooner.
- **Our own bounded transaction loop.** `withTransaction` no longer calls the driver's `session.withTransaction`, whose retry loop runs for up to 120 s and cannot be bounded on the installed driver (mongodb 7.9.1: `timeoutMS` and the session's `defaultTimeoutMS` are documented no-ops; review R3). Each attempt is `startTransaction`, the callback, `commitTransaction`, and `abortTransaction` on any failure before the commit.
  - **Unknown commit result:** an `UnknownTransactionCommitResult` retries **only the commit**. The commit may have applied, so the work is never run twice. Before this change the outer loop re-ran the whole transaction on that label.
  - **Errors the server answered** (transient errors such as write conflicts under contention) fail in milliseconds. They are retried with jittered backoff, and since J2 each retry must also start inside the budget (ADR-050). The 500-attempt cap is a safety net.
  - **Unreachable server** (server selection or network errors): a new attempt, or commit retry, starts only while a full server-selection window still fits in the **9 s budget**. The last attempt therefore ends inside the budget, under the drill's 10 s client timeout.
- **No change** to the drill, its 10 s client timeout, or any test's retry count.

## Alternatives considered

- **CSOT (`timeoutMS` / session `defaultTimeoutMS`):** the first version of this fix used it. The independent review found that the installed driver ignores it (R3), so the bound did not hold.
- **Keep the driver's `withTransaction`** and make the callback refuse to run after the budget: its commit retries would still be unbounded.
- **Raising the drill's client timeout:** hides the hang instead of removing it, and the brief forbids it.

## Consequences

- During an election a request answers within about 9 s, as a 503 the client can retry, instead of hanging.
- Contention behaves as before: 200 concurrent movements on one balance all commit (concurrency suite).

## Proof

`backend/tests/unit/db-failover-bounds.test.js`:

- the connection uses a 5 s server-selection timeout;
- an unreachable-server failure stops at the budget, and no attempt starts without a full server-selection window left;
- a write conflict may still retry late in the budget;
- an unknown commit result retries the commit and not the work;
- other errors abort the transaction.

The chaos drill was repeated 10 times in CI on the final code; the runs are listed in `docs/overnight-3/report.md`.
