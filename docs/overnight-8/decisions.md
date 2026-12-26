# Overnight-8 decisions made without the owner

Branch `build/auth-rough-edges`. Each entry: the decision, and why.

## A1: password reset email

1. **nodemailer is added** (11.4.0, pinned exactly, in `backend/package.json`). SMTP with STARTTLS, AUTH, MIME multipart and header encoding is too much to hand-write safely in a 250-line file. It has no runtime dependencies and ships its own type declarations, so no `@types` package was needed. `npm audit --omit=dev` stays at 0 vulnerabilities.
2. **Config names:** `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_SECURE` (`true`/`false`, default `false`), `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD`. An empty `SMTP_HOST` means "no SMTP" (the logging delivery), the same pattern as `METRICS_TOKEN`, so Compose can pass `${SMTP_USER:-}` without tripping validation.
3. **Half setups are refused at startup**, including the reverse case (SMTP settings without a host). A typo in the host variable name would otherwise quietly fall back to "no email".
4. **STARTTLS is required when a login is configured without implicit TLS** (`requireTLS`). The lint rule `sonarjs/no-clear-text-protocols` pointed at it, and it is right: a provider password must not cross the wire in clear. An unauthenticated relay (Mailpit) still works in plain text. No suppression was added.
5. **Transport error messages are not logged**, only an SMTP error code that matches `^[A-Z][A-Z0-9_]{1,31}$`. A transport error can quote the message it failed to send, and the message holds the link.
6. **The delivery stays fire-and-forget** (not awaited), as ADR-039's F29 amendment requires, so the 202 and its timing do not depend on SMTP. Failures are counted in a new counter, `supplychainx_password_reset_delivery_failures_total` (no labels).
7. **Mailpit `axllent/mailpit:v1.35.1`**, the newest release tag on Docker Hub on 2026-12-26. Inbox bound to `127.0.0.1:8025`. The SMTP port 1025 is not published to the host; only the API needs it, inside the Compose network. Local runs outside Compose can run Mailpit themselves and set `SMTP_HOST=localhost`.
8. **Compose points the API at Mailpit by default** (`SMTP_HOST=${SMTP_HOST:-mailpit}`), so `docker compose up` gives a working reset with no setup. The worker sends no email and gets no SMTP settings.
9. **A compose-smoke CI step proves the whole path in Docker:** register, request a reset, find exactly one email in Mailpit's API, follow its link, log in with the new password. Docker may not be used on this machine (another project's containers), so this runs only in CI.
10. **Invitations are not moved to SMTP** in this run. The item names password reset only; the transport is reusable when someone wants it.

## A2: refresh retry grace window

1. **Setting `REFRESH_REUSE_GRACE_SECONDS`**, default 20, whole seconds from 0 to 60. 0 turns the window off. The cap stops a typo (`2000`) from turning reuse detection into a minutes-long replay window.
2. **The window starts at the first rotation and never moves.** A retry keeps the presented token's `revokedAt` and only repoints its `replacedByTokenHash`. So a second lost reply can be retried while the original 20 s last, and no longer.
3. **A successor revoked by a retry is not retryable.** It has no `replacedByTokenHash`, so presenting it (it was in the lost reply, so only an interceptor could hold it) is theft.
4. **Concurrent retries both get 200; only the later one's token stays live.** The loser of the conditional update re-runs its transaction (write-conflict retry) against the winner's successor and replaces it. A 401 to the loser without revoking the family was rejected: if the attacker won the race, the real client would be signed out while the attacker's token stayed live and unnoticed. With the chosen behaviour, the holder of the dead token trips reuse detection on its next refresh. The requirement "at most one valid live token" holds either way.
5. **The retry queries are scoped by `orgId`.** They take it from the token row. The tenant-scope fitness test needs no allowlist entry for them.
6. **One existing test runs with the window off.** `backend/tests/integration/auth.test.js` "rotates refresh token cleanly and revokes entire family on reuse detection" presents the just-rotated cookie while its successor is unused. That is exactly the case A2 makes succeed. Its assertions are unchanged. It now builds its app with `REFRESH_REUSE_GRACE_SECONDS=0`, so it still proves the strict policy, and the default is covered by `refresh-grace-retry.test.js`. **The owner should review this.** The alternative was to change its expected status, which would have deleted a strict-mode check.
7. **The F6 race test is untouched.** It passed 12 out of 12 runs (and 51 more as a repeated copy, see the report) under the default window: all ten requests read the token before the winner commits, so the losers take the existing conflict path. A new test covers the same shape under the window with the weaker, timing-proof invariant (at most one live token).
8. **Client: one retry on a network error only.** `refreshAccessToken` retries once when `fetch` rejects (no response), inside the same Web Lock hold. HTTP answers are never retried. Without this, a lost reply still signed the tab out on the client side (the auth-failure hook) before the server window could help. BroadcastChannel was not added: the Web Lock already gives mutual exclusion across tabs (ADR-037), and sharing the access token between tabs only saves a request.
9. **New counter `supplychainx_refresh_grace_retries_total`** for monitoring how often the window is used.

## A3: login timing

1. **The dummy hash is made per auth service, asynchronously, when `createAuthService` runs** (that is, once at app start), from 32 random bytes and with the service's own `bcryptRounds`. A module-level hash would run at import time even in processes that never log anyone in (the worker), and it could not follow the test cost factor.
2. **An inactive account is compared against the dummy, not its real hash.** A disabled account then behaves exactly like an unknown address. Comparing against its real hash would do the same work, but a correct password would still produce a different answer path.
3. **Registration and invite acceptance keep `409 EMAIL_EXISTS`**, as the item says. ADR-056 records why that is accepted for now and that a verify-by-email sign-up would close it.
4. **The test spies on `bcrypt.compare` and checks the cost factor of the hash compared** (`bcrypt.getRounds`). It has no wall-clock assertion.
