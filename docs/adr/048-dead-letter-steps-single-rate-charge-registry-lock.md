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
