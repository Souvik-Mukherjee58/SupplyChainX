# ADR-054: Password Reset Email over SMTP, Mailpit Locally

## Status

Accepted (overnight-8, item A1). Completes the delivery half of [ADR-039](039-password-reset-delivery-port.md).

## Context

ADR-039 put password reset behind a `PasswordResetDelivery` port whose only implementation logged that a reset was requested. Nobody received the link, so the flow could not be completed anywhere, not even locally. A real mailer needs an SMTP server; the unattended run may not create provider accounts or secrets, but it can add a local one.

## Decision

1. **An SMTP delivery behind the same port.** `createSmtpPasswordResetDelivery` (`backend/src/modules/auth/smtpPasswordResetDelivery.js`) sends one message per request: the reset link (token in the URL fragment, as before) and its expiry, as plain text and as simple HTML with the link escaped. It depends only on a `sendMail` port; nodemailer is used in one file, `backend/src/integrations/smtpTransport.js`.
2. **Chosen by configuration, validated at startup.** `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_SECURE` (`true` for TLS from the first byte), `SMTP_FROM`, and optional `SMTP_USER` / `SMTP_PASSWORD`. `loadConfig` refuses a half setup: a host without a from address, a user without a password or the reverse, a port outside 1-65535, or other SMTP settings without a host. With no `SMTP_HOST` the logging delivery stays, unchanged. A delivery passed to `createApp` still wins (tests).
3. **No credentials in clear.** When a login is configured and `SMTP_SECURE` is false, the transport sets `requireTLS`: the send fails unless the server offers STARTTLS. Only an unauthenticated relay (Mailpit) is spoken to in plain text.
4. **A failure tells nothing.** The delivery is still started without being awaited (ADR-039, F29), so the request answers `202 { accepted: true }` whatever happens. A failure is logged as `Password reset delivery failed` with the user id and the SMTP error code only (the transport's message is dropped, because it may quote the email), and counted in `supplychainx_password_reset_delivery_failures_total`.
5. **Mailpit for local development.** `docker-compose.yml` runs `axllent/mailpit:v1.35.1` with its web inbox on `127.0.0.1:8025` only, and points the API at it (`SMTP_HOST=mailpit`, port 1025) unless the environment overrides it. It is not in `docker-compose.prod.yml`.
6. **nodemailer 11.4.0, pinned,** is the one new runtime dependency. SMTP with STARTTLS, AUTH, MIME multipart and address encoding is too much to hand-write safely; nodemailer has no runtime dependencies and ships its own types.

## Alternatives considered

- **A provider's HTTP API** (SendGrid, Postmark, SES): ties the code to one vendor and needs an account to test; SMTP works with all of them and with Mailpit.
- **Await the delivery and answer 202 after it:** the response time would then show whether the address exists (F29).
- **Retry failed sends through the outbox/queue:** more durable, but a reset link is short-lived and the user can simply ask again; the metric makes failures visible. Left for later if failures turn out common.

## Consequences

- `docker compose up` gives a working reset end to end: the email is in Mailpit.
- Production sends no reset email until an owner configures a real provider ([OWNER-TASKS.md](../OWNER-TASKS.md)).
- Invitations still use their logging delivery; the same transport could serve them later.

## Proof

- `backend/tests/unit/smtp-password-reset-delivery.test.js`: the message (to, from, link and expiry in text and escaped HTML), a failure that rejects without the link, the delivery chosen from config, STARTTLS required with a login, and every refused half setup.
- `backend/tests/integration/password-reset-smtp.test.js`: real nodemailer composing the message (JSON transport): one request gives exactly one email whose link resets the password and ends every session; a failing transport still answers 202, logs once without the link, and increments the metric.
- [before](../overnight-8/evidence/A1-before.txt), [after](../overnight-8/evidence/A1-after.txt).
