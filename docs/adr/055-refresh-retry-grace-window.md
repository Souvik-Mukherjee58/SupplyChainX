# ADR-055: A Short Grace Window for Retrying a Lost Refresh Reply

## Status

Accepted (overnight-8, item A2). Supersedes point 2 of [ADR-037](037-refresh-rotation-concurrency.md) ("no server-side grace window") for one narrow case. Everything else in ADR-037 stands.

## Context

Each refresh rotates the refresh token, and presenting a rotated token again is treated as theft: the whole family is revoked (`TOKEN_REUSE_DETECTED`). ADR-037 listed one honest case this gets wrong: the server commits the rotation, but the reply carrying the new cookie never reaches the browser (a dropped connection, a mobile network handover, a proxy timeout). The browser still holds the old cookie, its retry looks like reuse, and the user is signed out on every device. ADR-037 declined a grace window without a separate security justification. The owner has now asked for one, limited to this case. This ADR records what it allows and why that is acceptable.

## Decision

1. **The retry case, exactly.** A presented token that is already revoked is accepted as a retry only if all of the following hold:
   - it was revoked by a rotation (it has `replacedByTokenHash`), not by logout, password reset, logout-all or a family revocation;
   - that rotation happened at most `REFRESH_REUSE_GRACE_SECONDS` ago (default 20, range 0 to 60, 0 turns the window off);
   - it has not expired;
   - its direct successor has never been used (still live);
   - the user is still active.
2. **What a retry does.** In one transaction (`retryLostRotationInTx`, `backend/src/modules/auth/authHelpers.js`): re-read the presented token, revoke its successor only if still live (a conditional update), point the presented token at a newly created successor, and create that successor in the same family. The reply is `200` with a fresh pair. Raw tokens are stored only as hashes, so the lost successor cannot be re-sent; a new one is issued. The presented token's `revokedAt` (the first rotation) is not changed, so retries never extend the window. A successor revoked by a retry has no `replacedByTokenHash`, so presenting it later is theft.
3. **Everything else stays theft, exactly as before.** Outside the window, a used successor (the user refreshed again), a token older than the latest rotation, a family ended by logout or password reset: the family is revoked and the answer is `401 TOKEN_REUSE_DETECTED`.
4. **Concurrency** (the ADR-037 pattern: conditional writes inside a transaction). Two retries of the same token both try to revoke the same live successor. One wins. The other hits a write conflict, the transaction runs again, and it re-reads the presented token, which now points at the winner's successor. It revokes that one and issues its own. Whatever the interleaving, the family holds at most one live token. A retry racing a normal use of the successor: if the use wins, the retry finds the successor used and revokes the family, as theft.
5. **Visibility.** Each accepted retry increments `supplychainx_refresh_grace_retries_total`. A sudden rise means more lost replies or someone replaying tokens.
6. **Client.** Within a tab, concurrent refreshes still share one request. Across tabs, the Web Locks API still serialises them (ADR-037). New: when the refresh request gets no response at all (`fetch` rejects), it is retried once while the lock is still held, so the window is used straight away instead of the tab signing the user out. An answer from the server, such as `TOKEN_REUSE_DETECTED`, is never retried. No new dependencies.

## What the window allows, and why it is acceptable

**The cost.** Someone who has a copy of the previous refresh cookie and presents it within 20 seconds of a rotation, before the real client uses the new token, gets a valid pair. Before this change they would have tripped reuse detection at that point.

**Why it is bounded.**

- The attacker needs the previous refresh token, an `HttpOnly` cookie (`Secure` in production) scoped to `/api/v1/auth`, inside a 20-second window that starts at a rotation they do not control.
- The successor they cause to be revoked belongs to the real client. When that client next refreshes (at the latest when its 15-minute access token expires, sooner with the client retry above), it presents a revoked token that is not retry-eligible. Reuse is detected, and the whole family, attacker's pair included, is revoked. The window delays detection by at most one access-token lifetime. It does not prevent detection.
- If the real client wins the race instead, the attacker's later attempt finds the successor used and trips detection at once.
- A stolen token that is older than the latest rotation, or presented after the window, is caught exactly as before.
- Logout, logout-all, password reset and deactivation revoke tokens without `replacedByTokenHash` on the successor, so nothing they end can be revived through the window.

**The benefit.** A lost reply no longer signs a user out everywhere. That kind of false alarm trains users to see "you were signed out for security reasons" as noise.

## Alternatives considered

- **Return the same successor on retry:** impossible without storing raw tokens, which ADR-037 and G7 rule out.
- **A client-sent "this is a retry" marker:** an attacker can send it too; it gives no security, only complexity.
- **A longer window (minutes):** widens the replay opportunity with no gain; a lost reply is retried within seconds.
- **No window, rely on the client:** the client cannot recover a cookie whose `Set-Cookie` it never received.

## Consequences

- `REFRESH_REUSE_GRACE_SECONDS` is a new optional setting (default 20).
- One existing test (`backend/tests/integration/auth.test.js`, "rotates refresh token cleanly and revokes entire family on reuse detection") presents the just-rotated cookie while the successor is unused. That is the retry case. It now runs with the window off (`REFRESH_REUSE_GRACE_SECONDS=0`), and its assertions are unchanged. The same case under the default is covered by the new tests.
- The F6 race test (ten concurrent first uses of one token) is unchanged and passes under the default window: every request reads the token before the winner commits, so the others take the conflict path.

## Proof

- `backend/tests/integration/refresh-grace-retry.test.js`: a lost reply then a retry within the window keeps the user signed in (fresh pair, same family, the unused successor revoked, exactly one live token); repeated retries within the window; a retry after the window revokes the family; the window can be turned off; reuse after the successor was used revokes the family; the successor a retry revoked is not itself retryable; two and ten concurrent retries leave at most one live token, issued by a retry; ten concurrent first uses do not fork; a stolen old token presented after the user refreshed again revokes the family; logout is not undone by a retry; config bounds.
- `frontend/tests/unit/refreshLostReply.test.js`: one retry after a network error, inside one hold of the lock; it gives up after a second; an answer from the server is not retried.
- [before](../overnight-8/evidence/A2-before.txt), [after](../overnight-8/evidence/A2-after.txt), [client before](../overnight-8/evidence/A2-client-before.txt), [client after](../overnight-8/evidence/A2-client-after.txt).
