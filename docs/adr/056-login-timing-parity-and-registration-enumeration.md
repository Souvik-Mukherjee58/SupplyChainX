# ADR-056: Login Does the Same Work for Every Address; Registration Still Reveals Emails

## Status

Accepted (overnight-8, item A3).

## Context

`executeLogin` (`backend/src/modules/auth/service.js`) returned at once for an unknown or inactive email but ran `bcrypt.compare` (tens of milliseconds at cost 10) for a real account. The error code and message were already identical, but the response time showed which emails have accounts. Anyone could probe for accounts, at up to the login rate limit (10 per IP per 15 minutes by default) and more from many addresses.

Registration reveals the same fact more directly: `POST /auth/register` with a taken email answers `409 EMAIL_EXISTS`, and so does accepting an invite for an address that already has an account.

## Decision

1. **A dummy hash for every failed lookup.** `createAuthService` hashes 32 random bytes once, when the service is built at startup, with the same cost factor as real password hashes (`bcryptRounds`: 10, or 4 under `NODE_ENV=test`, like every hash the service writes). For an unknown email or an inactive account, login compares the presented password against that dummy. Every login runs exactly one `bcrypt.compare`, against a hash of the same cost. The error stays `401 INVALID_CREDENTIALS`, "Invalid email or password".
2. **An inactive account is compared against the dummy, not its own hash.** Otherwise a correct password for a disabled account would behave differently from a wrong one, and nothing should be learned about a disabled account's password.
3. **No timing assertions in tests.** Wall-clock comparisons are flaky on shared runners. The test proves the cause instead: it spies on `bcrypt.compare`, checks one call per attempt, and checks that the hash compared has the same cost as a real one.
4. **Registration is not changed in this run.** It still answers `409 EMAIL_EXISTS` for a taken address, and invite acceptance does the same.
   - **Why accepted for now:** a person signing up needs a clear answer ("that address already has an account, sign in or reset your password"); a silent success would strand them. Sign-up is rate limited per IP (`AUTH_REGISTER_RATE_LIMIT_MAX`, default the login limit, per hour), so enumeration through it is slow. Login was the cheaper and quieter channel, and it is now closed.
   - **What would close it:** a verify-by-email sign-up. Registration always answers "check your email" whatever the address, and an email is sent either way: a verification link for a new address, a "you already have an account, here is how to sign in or reset" note for an existing one. The account and organisation are created only when the link is followed. It needs the SMTP delivery from [ADR-054](054-password-reset-email-over-smtp.md), a pending-registration model, and a change to the registration API contract and UI, so it is a feature of its own, not a fix.

## Alternatives considered

- **A fixed minimum response time for login** (as password reset has, F29): hides the difference but adds latency to every login, and it is fragile when bcrypt cost or hardware changes. Doing the same work is simpler and scales with the real cost.
- **Hash the dummy on every request:** doubles the work for failed logins and gives no extra protection.
- **A hard-coded dummy hash in the source:** would have to be kept in step with the cost factor by hand. Generating it from `bcryptRounds` at startup keeps them in step.

## Consequences

- Failed logins for unknown addresses now cost the same CPU as real ones, so a login flood costs the API the same either way. The rate limit bounds it.
- Startup does one extra bcrypt hash per auth service, in the background.
- Registration and invite acceptance still reveal whether an email has an account. Listed as open in the overnight-8 report.

## Proof

`backend/tests/integration/login-timing-parity.test.js`: unknown, inactive and wrong-password logins each run exactly one comparison against a hash of the real cost and answer the same error. The inactive account is compared against the dummy, the same one as an unknown address. A correct login still runs one comparison against its own hash. The dummy is made once. [before](../overnight-8/evidence/A3-before.txt), [after](../overnight-8/evidence/A3-after.txt).
