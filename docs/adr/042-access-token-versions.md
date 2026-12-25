# ADR-042: Immediate Revocation of Access Tokens by Token Version

## Status

Accepted (overnight 2, finding G3). Closes the 15-minute window left by F16 (deactivation revoked refresh tokens only). Builds on the cached `tokenVersion` check the owner approved in the earlier B3 decisions.

## Context

Access tokens are 15-minute JWTs checked only by signature. After a deactivation, a password reset or a role downgrade, the user's current access token kept working, with its old role, for up to 15 minutes.

## Decision

1. **Token version.** Each user has a `tokenVersion` (default 0), and every access token carries it as `tv`. Tokens issued before this change have no `tv` and count as 0.
2. **Bumped on:** deactivation, password reset, role change, and the new `POST /api/v1/auth/logout-all` ("log out everywhere", which also revokes every refresh token). Each bump happens in the same transaction as the change, with `$inc`, so concurrent changes add up.
3. **Checked on every authenticated request and socket handshake.** A token whose `tv` differs from the user's version, or whose user is inactive or gone, gets `401 TOKEN_REVOKED`. The web client already refreshes once on any 401. After a role change the refresh succeeds with a token carrying the new role. After a deactivation, reset or logout-all, the refresh tokens are revoked too, so the user is signed out.
4. **Cache.** The version and active flag come from an in-process cache with a 5-second TTL, backed by an indexed read of the user (`backend/src/modules/auth/tokenVersionService.js`). After a change commits, the entry is dropped on this replica at once and on the others through the existing Redis channel (the G2 user events). The TTL bounds how long another replica can miss an invalidation.
5. **When the version cannot be read** (the database is unreachable and nothing fresh is cached), writes fail closed with `503 SERVICE_UNAVAILABLE`. Reads (GET, HEAD, OPTIONS) and socket handshakes proceed on the token's own signed claims, as before this change. Both outcomes are counted in `supplychainx_token_check_unavailable_total{outcome}`.

## Measured cost

From `backend/tests/perf/auth-token-check.test.js`, run without coverage instrumentation, on one laptop against the in-memory MongoDB test replica set ([log](../evidence/sde3-code/G3-latency.txt)):

| Path                                         | p50       | p95       | p99       |
| -------------------------------------------- | --------- | --------- | --------- |
| JWT verification alone (for scale)           | 0.047 ms  | 0.104 ms  | 0.208 ms  |
| Version check, cache hit                     | 0.0006 ms | 0.0011 ms | 0.0014 ms |
| Version check, cache miss (one indexed read) | 0.75 ms   | 1.42 ms   | 3.39 ms   |

A miss happens at most once per user per 5 seconds per replica. The test asserts a cache hit stays under 0.1 ms at p95 and a miss under 25 ms.

## Alternatives considered

- **Redis-backed cache:** shared across replicas, but it adds a network round trip to every request, and when Redis is down the API would have to choose between failing every write or every read. The in-process cache plus pub/sub invalidation keeps the common path in memory.
- **Fail closed for reads too:** safer, but a database blip would then log every user out of read-only screens. The brief names writes as the expected fail-closed default.
- **Shorter access-token TTL:** narrows the window but never closes it, and multiplies refreshes.
- **A server-side deny list of token ids:** needs every token id stored, and is still a lookup per request.

## Consequences

- A revoked access token stops working on its next request on the replica that made the change, and within 5 seconds elsewhere even if pub/sub is lost.
- A role change forces one silent refresh for that user.
- If MongoDB cannot be read, a revoked token can still read for up to its remaining life; it cannot write.

## Proof

- `backend/tests/integration/token-revocation.test.js` ([before](../evidence/sde3-code/G3-before.txt), [after](../evidence/sde3-code/G3-after.txt)):
  - after a deactivation, a password reset or logout-all, the existing access token is refused on the next request;
  - a role downgrade takes effect on the next request (refused, then refreshed into the new role, which is forbidden);
  - requests racing a deactivation either succeed or are refused, never fail, and all are refused afterwards;
  - concurrent changes each bump the version;
  - when the version cannot be read, reads still work and writes get 503;
  - a socket cannot connect with a revoked token.

## Amendment (overnight-4 J5, audit-1 F36): no stale refill of the token-state cache

A token-state read in flight while `invalidateTokenState` ran could put the old state back in the cache, so a revoked token kept working on that replica for up to 5 s. Each user now has an invalidation generation. A read caches its result only if the generation is unchanged when the read returns. Otherwise the result is used for that request only. Proof: `backend/tests/integration/audit/f36-stale-cache-refill.test.js`.
