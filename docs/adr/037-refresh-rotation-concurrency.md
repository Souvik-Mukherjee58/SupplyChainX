# ADR-037: Refresh-Token Rotation Under Concurrency, and Two Browser Tabs

## Status

Accepted (overnight SDE-3 run, finding F6).

## Context

Each refresh rotates the refresh token: the presented token is revoked and replaced by a child. Presenting a revoked token is treated as theft and revokes the whole token family (reuse detection).

The rotation read the token, checked it was live, then marked it rotated with an unconditional update. Several requests carrying the same cookie could all pass the check before any of them wrote, so each created its own child. Ten concurrent refreshes of one token returned ten `200`s and forked the session into ten live children ([before](../evidence/sde3/F6-before.txt)). A stolen cookie used at the same moment as the real one was therefore never detected as reuse.

Two browser tabs of one user can hit this honestly: both see an expired access token and refresh at once with the same cookie.

## Decision

1. **Server: rotation is conditional.** `markRefreshTokenRotated` updates only `{ _id, revokedAt: null }`. Of several concurrent rotations exactly one matches; it creates the one child in the same transaction. Every other request gets no match, creates nothing, and is handled under the existing reuse policy: the family is revoked and the request fails with `401 TOKEN_REUSE_DETECTED`.
2. **No server-side grace window.** A window in which the just-rotated parent is still accepted (and returns the same child) would also accept a stolen parent for that window, so it weakens reuse detection. The owner's standing decision is not to add one without a separate security justification, and the client-side fix below removes the need.
3. **Client: tabs take turns.** `refreshAccessToken()` (`frontend/src/api/client.js`) runs the refresh request inside the Web Locks API lock `supplychainx-auth-refresh`, shared by every tab of the origin. A second tab waits until the first has finished; by then the browser holds the new cookie, so the second refresh presents the child and succeeds. Within a tab, the existing shared promise still collapses concurrent callers into one request.
4. Where `navigator.locks` is missing (very old browsers), the refresh runs without the lock. Two tabs refreshing in the same instant there are logged out and sign in again: safe, not silent.

## Alternatives considered

- **BroadcastChannel only** (the owner's earlier preference for coordination): it can announce a new access token to other tabs, but it cannot give mutual exclusion; two tabs can both decide to refresh before either message arrives. It could be added later to share the access token and save the second request, but it is not needed for correctness.
- **Leader election in localStorage:** racy without a lock, more code than Web Locks.
- **Grace window on the server:** rejected, see point 2.

## Consequences

- The session can no longer fork; a stolen token used concurrently with the real one now trips reuse detection.
- Two tabs refreshing together cause two sequential refresh requests, both successful.
- A refresh request lost in flight after the server committed (network drop) still looks like reuse on retry and logs the user out; unchanged from before.

## Proof

- `backend/tests/integration/refresh-rotation-race.test.js` (real MongoDB replica set): 10 concurrent refreshes of one token give exactly one `200`, nine `TOKEN_REUSE_DETECTED`, and exactly one child in the family ([before](../evidence/sde3/F6-before.txt), [after](../evidence/sde3/F6-after.txt)).
- `frontend/tests/unit/refreshLock.test.js`: the refresh request runs inside the named lock, refreshes are serialised, and the code still works without the API ([before](../evidence/sde3/F6-client-before.txt), [after](../evidence/sde3/F6-client-after.txt)).

## Amendment (overnight-8 A2): point 2 superseded for one case

The owner asked for a grace window limited to the lost-reply case. [ADR-055](055-refresh-retry-grace-window.md) adds one: a token rotated within `REFRESH_REUSE_GRACE_SECONDS` (default 20) whose direct successor is still unused may be presented again and gets a fresh pair in the same family. The unused successor is revoked, and the family never holds more than one live token. Every other reuse is still theft. The consequence above ("A refresh request lost in flight ... logs the user out") no longer holds inside the window.
