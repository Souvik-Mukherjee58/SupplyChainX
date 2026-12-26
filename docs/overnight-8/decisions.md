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
