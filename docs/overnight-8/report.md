# Overnight 8: report (branch `build/auth-rough-edges`)

Branched from `origin/main` at `081f152`. Decisions made without the owner: [decisions.md](decisions.md). Evidence: [evidence/](evidence/).

| Item                                                | Status |
| --------------------------------------------------- | ------ |
| A1: password reset can be completed                 | Fixed  |
| A2: a lost refresh reply does not sign the user out | Fixed  |
| A3: login timing does not reveal accounts           | Fixed  |

## Commits

- `c4cb3d7` A1: SMTP delivery for password reset, Mailpit in Compose, ADR-054.
- `fe06b49` A2: grace window for retrying a lost refresh reply, client retry, ADR-055 (ADR-037 amended).
- `682e97b` A3: dummy bcrypt hash for unknown and inactive logins, ADR-056.
- This report.

## A1: password reset can be completed

**Change.**

- `backend/src/modules/auth/smtpPasswordResetDelivery.js` is a new delivery behind the existing `PasswordResetDelivery` port. It sends one email with the reset link (token still in the URL fragment) and its expiry, as plain text and as simple HTML with the link escaped.
- `backend/src/integrations/smtpTransport.js` is the only file that uses nodemailer.
- When `SMTP_HOST` is set the API uses SMTP; otherwise it keeps the logging delivery, unchanged. A delivery passed to `createApp` still takes precedence.
- **Startup validation:** `loadConfig` refuses a half setup:
  - a host without a valid from address;
  - a user without a password, or a password without a user;
  - a port outside 1 to 65535;
  - a bad `SMTP_SECURE` value;
  - SMTP settings without a host.
- **STARTTLS:** when a login is configured without implicit TLS, STARTTLS is required (`requireTLS`).
- **Delivery failure:** the request still answers `202 { accepted: true }` for every address (the delivery is still not awaited, F29). The failure is logged as `Password reset delivery failed` with the user id and the SMTP error code only, never the link. It is counted in `supplychainx_password_reset_delivery_failures_total`.
- **Mailpit:** `axllent/mailpit:v1.35.1` is in `docker-compose.yml` only, with its inbox on `127.0.0.1:8025`. The API points at it by default (`SMTP_HOST=${SMTP_HOST:-mailpit}`, port 1025). `docker-compose.prod.yml` is unchanged.
- **Docs:** README (local inbox, production needs a provider), `docs/OWNER-TASKS.md` (provider setup, secrets table, the metric to watch), `.env.example`, ADR-054.
- **CI:** compose-smoke has a new step that registers a user, requests a reset, finds exactly one email in Mailpit's API, follows its link and logs in with the new password.

**Tests (failing output recorded first:** [A1-before.txt](evidence/A1-before.txt), then [A1-after.txt](evidence/A1-after.txt)**).**

- `backend/tests/unit/smtp-password-reset-delivery.test.js` (17), using a fake transport:
  - the message fields: link and expiry in text and escaped HTML;
  - a transport failure rejects with the SMTP code and without the link;
  - the delivery is chosen from config;
  - auth and STARTTLS on the real transport;
  - every refused half setup.
- `backend/tests/integration/password-reset-smtp.test.js` (3), with real nodemailer composing the message and the JSON transport in place of the network:
  - one request gives exactly one email; its link resets the password and ends both existing sessions; the token is in no log line;
  - an unknown address gets the same answer and no email;
  - a failing transport still gives 202 for both addresses, logs once without the link, and increments the metric.

**Dependency.** nodemailer 11.4.0, pinned exactly (decision A1.1). It ships its own types, so no other package was added. `npm audit --omit=dev` reports 0 vulnerabilities.

## A2: a lost refresh reply does not sign the user out

**Change.**

- `validateIncomingRefreshToken` now accepts a revoked token as a retry only if all of these hold (`REFRESH_REUSE_GRACE_SECONDS`, default 20, 0 to 60, 0 turns it off):
  - it was revoked by a rotation;
  - the rotation is inside the window;
  - the token has not expired;
  - the user is active.
- **The retry** (`retryLostRotationInTx`) runs in one transaction with conditional, org-scoped writes (`refreshRetry.repository.js`):
  - re-read the presented token;
  - revoke its direct successor only if that is still unused;
  - point the token at a new successor in the same family;
  - create the new successor;
  - answer 200 with a fresh pair.
- **Theft as before:** if the successor was used, the family is revoked and the answer is `TOKEN_REUSE_DETECTED`, exactly as today. The same happens for a retry outside the window, for a token older than the latest rotation, and for a family ended by logout or password reset.
- **Concurrent retries:** they conflict on the successor. The loser's transaction re-runs against the winner's successor, so the family never holds more than one live token (decision A2.4).
- **New counter:** `supplychainx_refresh_grace_retries_total`.
- **Frontend check:**
  - Within a tab, concurrent refreshes already shared one request; an existing test covers it.
  - Across tabs, the Web Locks API already serialises refreshes (ADR-037).
  - New: a refresh that gets no response at all is retried once inside the same lock hold, so the window is used before the tab signs the user out. An answer from the server is never retried.
  - BroadcastChannel was not needed (decision A2.8).
- **Docs:** ADR-055 records the security trade-off. ADR-037 is amended: its point 2 is superseded for this case.

**Tests (failing first:** [A2-before.txt](evidence/A2-before.txt), [A2-client-before.txt](evidence/A2-client-before.txt); after: [A2-after.txt](evidence/A2-after.txt), [A2-client-after.txt](evidence/A2-client-after.txt)**).**

- `backend/tests/integration/refresh-grace-retry.test.js` (16):
  - a lost reply then a retry within the window keeps the user signed in: fresh pair, same family, unused successor revoked, `/me` works, rotation continues;
  - repeated retries inside the window;
  - a retry after the window revokes the family;
  - the window can be turned off;
  - reuse after the successor was used revokes the family;
  - the token a retry revoked is not retryable;
  - two concurrent retries leave exactly one live token, one a retry issued;
  - ten concurrent retries leave at most one live token;
  - ten concurrent first uses under the window do not fork;
  - a stolen old token presented after the user refreshed again revokes the family;
  - logout is not undone by a retry;
  - config default and bounds.
  - Before the fix, 9 of 14 failed. The 5 that passed were the theft cases, which must keep passing.
- `frontend/tests/unit/refreshLostReply.test.js` (3): one retry after a network error inside one lock hold; it gives up after the second; a server answer is not retried. Before the change, 2 of 3 failed.
- The file was run 6 times in a row before the two ten-way tests were added, and 4 more times after: 10 runs, all passed.

**Existing test changed (owner review requested, decision A2.6).** The test "rotates refresh token cleanly and revokes entire family on reuse detection" in `backend/tests/integration/auth.test.js` presents the just-rotated cookie while its successor is unused. That is exactly the lost-reply case, so under the new default it got 200 instead of 401 ([A2-before.txt](evidence/A2-before.txt), last lines). Its assertions are unchanged. It now builds its app with `REFRESH_REUSE_GRACE_SECONDS=0`, so it still proves the strict policy. The F6 race test (`refresh-rotation-race.test.js`) is unchanged and passed all 63 local runs under the default window (see Left open).

## A3: login timing does not reveal accounts

**Change.**

- `createAuthService` hashes 32 random bytes once at startup, with the same `bcryptRounds` as real hashes.
- `executeLogin` compares unknown and inactive accounts against that dummy. An inactive account is not compared against its own hash.
- Every login now runs exactly one `bcrypt.compare`. The error is still `401 INVALID_CREDENTIALS` "Invalid email or password".
- ADR-056 records:
  - that registration and invite acceptance still answer `409 EMAIL_EXISTS`;
  - why that is accepted for now: the user needs a clear answer, and sign-up is rate limited per IP per hour;
  - what would close it: a verify-by-email sign-up flow.

**Tests (failing first:** [A3-before.txt](evidence/A3-before.txt), then [A3-after.txt](evidence/A3-after.txt)**).** `backend/tests/integration/login-timing-parity.test.js` (3) spies on `bcrypt.compare`. It has no wall-clock assertions.

- Unknown, inactive and wrong-password logins each run one comparison against a hash of the real cost factor, and answer the same error.
- The inactive and unknown cases compare against the same dummy.
- A correct login runs one comparison against its own hash.
- The dummy is made once.

## API and config changes

- **API contracts:** unchanged. `POST /auth/refresh` now answers 200 instead of `401 TOKEN_REUSE_DETECTED` in one case: a retry of a token rotated within the window whose successor is unused. This is the behaviour A2 asks for. Response shapes, codes and messages are otherwise the same.
- **New optional environment variables** (all backward compatible; unset gives the old behaviour except the refresh window):
  - `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_SECURE` (false), `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD`;
  - `REFRESH_REUSE_GRACE_SECONDS` (20).
- **New metrics:** `supplychainx_password_reset_delivery_failures_total`, `supplychainx_refresh_grace_retries_total`.
- **Compose:** a new `mailpit` service; the `api` service gets SMTP settings and depends on Mailpit. The production compose files are unchanged.
- **New dependency:** `nodemailer` 11.4.0 (backend).

## Local gates

| Gate                                    | Result                                                                                                                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| lint (`eslint . --max-warnings=0`)      | pass                                                                                                                                                                                                                   |
| typecheck                               | pass                                                                                                                                                                                                                   |
| layer-check                             | pass                                                                                                                                                                                                                   |
| circular-check                          | pass                                                                                                                                                                                                                   |
| format (`prettier --check .`)           | pass                                                                                                                                                                                                                   |
| docs:check, purpose:check, shared:check | pass                                                                                                                                                                                                                   |
| dup (jscpd)                             | pass (1.54%, threshold 2%)                                                                                                                                                                                             |
| audit:prod                              | 0 vulnerabilities                                                                                                                                                                                                      |
| backend tests                           | 173 files, 1157 tests, all passed                                                                                                                                                                                      |
| frontend tests                          | 49 files, 435 tests, all passed (run after A2; A3 touched no frontend code)                                                                                                                                            |
| ML tests                                | 242 passed, run from `ml-service/`. From the repo root, 2 fail because pydantic reads the owner's untracked root `.env` (placeholder `ML_INTERNAL_TOKEN`); unrelated to this branch, which does not touch `ml-service` |
| knip                                    | **not run locally:** it crashes with `RangeError: Array buffer allocation failed` (a memory limit on this machine), on unchanged `main` as well. Passed in CI (all three runs)                                         |

**Checks that ran only in CI because of the Docker rule:** the Docker image build, compose-smoke (including the new Mailpit reset step), chaos, backup-restore drill, e2e, k6 smoke, the Redis integration suite, and the mutation jobs. No Docker command was run on this machine. Backend tests used the in-memory MongoDB replica set.

## CI

- A1 (`c4cb3d7`): run 51974929358, all 16 jobs passed. compose-smoke logged "Password reset completed through Mailpit".
- A2 (`fe06b49`): run 51977435705, all 16 jobs passed.
- A3 (`682e97b`): run 51978163693, all 16 jobs passed. This is the final CI run on code; the report commit after it changes only `docs/`.

Final run 51978163693 (`682e97b`), each job:

| Job                       | Result  |
| ------------------------- | ------- |
| lint-typecheck-audit      | success |
| backend-tests             | success |
| backend-redis-integration | success |
| frontend-tests            | success |
| ml-tests                  | success |
| backend-mutation          | success |
| frontend-mutation         | success |
| ml-mutation               | success |
| concurrency-10x           | success |
| e2e                       | success |
| docker-build              | success |
| compose-smoke             | success |
| chaos                     | success |
| backup-restore-drill      | success |
| k6-smoke                  | success |
| prometheus-rules          | success |

No job failed in any of the three runs, so no re-runs were needed.

## Decisions made without the owner

All are in [decisions.md](decisions.md). The ones that most need a look:

1. nodemailer added (A1.1).
2. STARTTLS required with SMTP auth (A1.4).
3. Concurrent retries: both get 200 and the later one's token stays live, instead of 401 to the loser (A2.4).
4. The `auth.test.js` reuse case runs with the window off, assertions unchanged (A2.6).
5. Client retries the refresh once on a network error (A2.8).
6. An inactive account is compared against the dummy hash (A3.2).

## Left open

- Registration and invite acceptance still reveal whether an email has an account (`409 EMAIL_EXISTS`); ADR-056 describes the verify-by-email flow that would close it.
- Production sends no reset email until an owner configures a real SMTP provider ([OWNER-TASKS.md](../OWNER-TASKS.md)).
- Invitations still use the logging delivery; the new SMTP transport could serve them.
- The F6 race test passes under the default window because all ten requests read the token before the first commit. A run where one request reads after the commit would take the retry path, and that test would fail. It did not happen in 63 local runs (12 runs of the file, plus one run of a temporary, uncommitted copy with `repeats: 50`) or in CI. The new ten-way test asserts the invariant that holds whatever the timing.
- knip could not run on this machine (memory); CI covers it.
