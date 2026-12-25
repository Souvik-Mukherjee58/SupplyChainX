# ADR-048: Dead-Letter Steps, One Rate-Limit Charge per Request, and a Registry Lock

## Status

Accepted (overnight 3, item H5). Fixes audit findings A12, A14 and A16 from [overnight 2](../overnight-2/audit.md).

## A12: dead-lettering after the work committed

**Context.** A job runs its work and writes its ledger row (`ProcessedJob`) in one transaction; its after-commit step (the real-time publish) runs after. If the publish kept failing, the job eventually dead-lettered. `recordDeadLetter` then set the outbox event to `DEAD_LETTER`, over the `COMPLETED` the transaction had written. That parked the aggregate, so no later event for that product and warehouse was dispatched. Replaying the record deleted the ledger row and ran the job again ([before](../evidence/sde3-9b/H5-A12-before.txt)).

**Decision.**

- **Recording.** `recordDeadLetter` reads the ledger. When the job's work committed:
  - the outbox event stays `COMPLETED` (set again if needed), so the aggregate moves on;
  - the dead-letter record gets `failedStep: 'post_commit'`. Records of jobs whose work did not commit get `failedStep: 'work'` and park the aggregate as before.
- **Guard.** `markOutboxDeadLetter` never matches a `COMPLETED` event.
- **Replay.** A `post_commit` record is replayed by `modules/dlq/publishReplay.js`. It publishes the notification stored in the ledger result, marks the ledger's `postCommit` done, and marks the record replayed, with an audit row. It never deletes the ledger or runs the work.
  - If the real-time channel is down, the replay is `503 SERVICE_UNAVAILABLE` and the record stays `PENDING`.
  - The publish happens before the bookkeeping transaction, so a failure between them can publish twice. The notification has the same id both times.

## A14: rate limits

**Context.** The API limiter runs for every `/api/v1` request before authentication, and `authenticate` runs it again once the user is known. Both passes charged the IP, so authenticated traffic used two points of the per-IP budget per request ([before](../evidence/sde3-9b/H5-A14-before.txt)). `/auth/register` had no limiter of its own.

**Decision.**

- **One charge per key.** The limiter remembers, per request (a `WeakMap` keyed by the request), which keys it has charged. The IP is charged on the first pass, and the user on the first pass that knows the user. Neither is charged twice.
- **Sign-up limiter.** `/auth/register` has a per-IP limiter: `authRateLimitMax` (`AUTH_RATE_LIMIT_MAX`) per hour, returning `429 RATE_LIMITED`, like login's.

**Alternative.** Separate pre-auth (IP) and post-auth (user) limiters. That would change the limiter's public shape, which tests and the Redis suite use directly, for the same effect.

## A16: registry compare-and-swap and immutable versions

**Context.** `promote_cas` read the pointer, compared `cas_seq` and wrote the new pointer with no lock between the read and the write. Two promotions from one sequence could both succeed. `save_version` overwrote an existing version's artifact and manifest in place ([before](../evidence/sde3-9b/H5-A16-before.txt)).

**Decision.**

- **Lock.** `promote_cas` (and so `rollback`) holds a per-model lock file, `active.lock`, while it reads, compares and writes. The lock is created with `O_CREAT | O_EXCL`, which is atomic on Linux and Windows.
  - Waiters retry for up to 10 s, then get `RegistryLockTimeoutError`, a CAS conflict (409).
  - A lock older than 60 s is treated as left by a crashed process and removed.
- **Immutable versions.** `save_version` creates the version directory with `mkdir` (no `exist_ok`). That claims the name atomically, and an existing version raises `RegistryVersionExistsError` (an integrity error) without touching it.

**Alternative.** `fcntl`/`msvcrt` byte-range locks: platform-specific, and released implicitly on close in ways that are easy to get wrong. A lock file works the same everywhere the registry runs.

## Proof

- `backend/tests/integration/audit/a12-dead-letter-after-commit.test.js`
- `backend/tests/integration/audit/a14-rate-limits.test.js`
- `ml-service/tests/test_registry_atomicity.py`: concurrent promotions over five runs, a held lock, refused overwrite.

## Amendment (overnight 4, J3): replay claims, OS registry locks, staged saves

- **A12 replays (reviews R8, R9).**
  - **Claim first:** every replay claims its record with one conditional write (`PENDING` to `REPLAYED`). A concurrent replay gets `409 ALREADY_REPLAYED`. A publish that cannot happen releases the claim.
  - **No second publish:** a publish-only replay publishes only while the ledger's `postCommit` is still `PENDING`. A job that failed after its publish succeeded is recorded with `failedStep: 'none'`.
- **A16 lock (review R11).** The `O_EXCL` lock file with stale-lock removal is replaced by an OS advisory lock on `active.lock`: `fcntl.flock` on Linux, `msvcrt.locking` on Windows. The operating system releases it when the holder's file closes, including when the process dies, so there is no staleness to detect. No waiter ever deletes a holder's lock, and the file stays on disk. This replaces the alternative this ADR first rejected: the platform-specific part is two one-line functions, and the behaviour is the same on both platforms.
- **A16 saves (review R12).** A version is written into a private temporary directory and renamed to its name in one step. A save that fails part way leaves no version behind, and of two concurrent saves one rename wins.

## Amendment (overnight-4 J5, audit-1 F13): rate limits survive Redis error replies

The Redis limiters switched to memory only when the client was not `ready`. An error reply from a `ready` client (READONLY or OOM during a failover) was rethrown and failed every API request with 500. Each `RateLimiterRedis` now has an in-memory `insuranceLimiter` with the same points and window, the library's mechanism for this case. Requests are then limited per instance until Redis answers again. Proof: `backend/tests/unit/rate-limit-redis-error.test.js`.

## Amendment (overnight-4 J5, audit-1 F15): one code for every 429

The API limiter answered `RATE_LIMIT_EXCEEDED` and the auth limiters `RATE_LIMITED`. Both now answer `RATE_LIMITED` (decision D9 in `docs/overnight-4/decisions.md`).
