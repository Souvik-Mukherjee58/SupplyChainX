# ADR-039: Password Reset Behind a Delivery Port

## Status

Accepted (overnight SDE-3 run, finding F16, partial). Email delivery itself is an owner task.

## Context

There was no way to reset a forgotten password: the only recovery was a new account. Sending a reset link needs an email provider, an account and a secret, which the unattended run may not create. Invitations already solve the same problem with a delivery port (`backend/src/modules/rbac/inviteDelivery.js`): the API hands a message to a pluggable `deliver`, and the default only logs that something was created.

## Decision

1. **Endpoints.** `POST /api/v1/auth/password-reset/request { email }` always answers `202 { accepted: true }`, whether or not the address exists, so it cannot be used to discover accounts. `POST /api/v1/auth/password-reset/confirm { token, password }` sets the password. Both share the login rate limit per IP.
2. **Token.** 32 random bytes, base64url. Only its SHA-256 is stored (`PasswordResetToken`), with a 30-minute expiry, single use (`usedAt`, set conditionally, so of two concurrent confirmations exactly one succeeds), and a newer request retires older unused tokens. Rows are removed a day after expiry (TTL index).
3. **Reset effects,** in one transaction: new password hash, token used, every refresh token of the user revoked (all sessions end), audit `user.password_reset`.
4. **Delivery port.** `PasswordResetDelivery.deliver({ userId, email, resetUrl, expiresAt })`, injected through `createApp({ passwordResetDelivery })`. The default sends nothing and logs only the user id and expiry. The link puts the token in the URL fragment (`/reset-password#token=...`), so it never reaches a server or proxy access log.
5. **Never logged.** No log line contains the token; the test captures every line the app writes and checks.

## Alternatives considered

- **Admin-only reset** (the owner sets a temporary password): no delivery needed, but the owner learns the password and must pass it on by another channel.
- **Reuse the invite collection for reset tokens:** different lifecycle and fields; a separate model keeps each simple.
- **A reset code shown in the API response:** defeats the purpose; whoever knows the email could reset the account.

## Consequences

- Until an owner wires a mailer ([OWNER-TASKS.md](../OWNER-TASKS.md)), a reset can be requested but not completed by the user. That is safe, and it is recorded as partial.
- The web app has no reset page yet. The link targets `/reset-password` on `CORS_ORIGIN`; building the page is follow-up work.
- The response time of `request` differs slightly between known and unknown addresses (a database write and the delivery call). The rate limit bounds probing; a constant-time path was not built overnight.

## Proof

`backend/tests/integration/password-reset.test.js` ([before](../evidence/sde3/F16-reset-before.txt), [after](../evidence/sde3/F16-reset-after.txt)): the same answer for known and unknown addresses; a reset sets the new password, ends every session, and the token works once; two concurrent confirmations, exactly one succeeds; expired, made-up and superseded tokens are refused; the token appears in no log line and is stored only as a hash.

## Amendment (overnight-4 J5, audit-1 F29): the same response time for every address

The answer was already the same for known and unknown addresses, but an unknown one returned at once while a known one waited for its token write and delivery. Every reset request now answers no sooner than a fixed 300 ms floor. The delivery call is started but not awaited, so a slow mail provider does not show in the response time; a delivery failure is logged as before. Proof: `backend/tests/integration/audit/f29-reset-timing.test.js`.
