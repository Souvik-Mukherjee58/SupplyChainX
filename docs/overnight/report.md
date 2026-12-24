# Overnight run: SDE-3 hardening programme, report

Branch `build/sde3-hardening`, from origin/main `5f2f46d`, pushed. Nothing was pushed to `main`, no pull request was opened, and nothing was deployed. Decisions taken without the owner are in [decisions.md](decisions.md) (D0 to D9), blockers and pre-existing failures in [blockers.md](blockers.md).

## Findings

| ID   | Finding                                                                                                                                              | Status                                                                                     | Commits                         | Evidence (before / after)                                                                                                                                                                                                     | Tests                                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F6   | Concurrent refreshes of one refresh token forked the session (10 requests, 10 children)                                                              | **Fixed**                                                                                  | `e354081`, `88099c3`            | [before](../evidence/sde3/F6-before.txt) / [after](../evidence/sde3/F6-after.txt); client [before](../evidence/sde3/F6-client-before.txt) / [after](../evidence/sde3/F6-client-after.txt)                                     | `backend/tests/integration/refresh-rotation-race.test.js` (real MongoDB), `frontend/tests/unit/refreshLock.test.js`                                        |
| F10  | `/ready` failed (503) whenever the ML service was down, taking the API out of rotation                                                               | **Fixed**                                                                                  | `57aeeaf`                       | [before](../evidence/sde3/F10-before.txt) / [after](../evidence/sde3/F10-after.txt)                                                                                                                                           | `backend/tests/integration/readiness.test.js` (MongoDB down via a real closed connection)                                                                  |
| F8   | An ML outage longer than about 1.5 s dead-lettered every anomaly check                                                                               | **Fixed**                                                                                  | `29c46bc`, `35bc0ce`, `d867c67` | [before](../evidence/sde3/F8-before.txt) / [after](../evidence/sde3/F8-after.txt); [real BullMQ](../evidence/sde3/F8-bullmq-after.txt); [chaos drill in CI](../evidence/sde3/F8-chaos-ci-51321627584.txt)                     | `backend/tests/integration/ml-dependency-retry.test.js`, `backend/tests/integration-redis/dependency-retry.test.js`, `scripts/chaos/chaos.sh` (ML section) |
| B2   | Worker jobs called ML and published to Redis inside the transaction: repeated on retry, published on rollback, and data lost when the publish failed | **Fixed**                                                                                  | `f21b6a6`                       | [before](../evidence/sde3/B2-before.txt) / [after](../evidence/sde3/B2-after.txt)                                                                                                                                             | `backend/tests/integration/side-effects-after-commit.test.js` (real MongoDB)                                                                               |
| F14  | Notifications ignored `recipientRoles`; read state was org-wide                                                                                      | **Partial** (live socket broadcasts still go to the whole org)                             | `0334412`                       | [before](../evidence/sde3/F14-before.txt) / [after](../evidence/sde3/F14-after.txt); migration [before](../evidence/sde3/F14-migration-before.txt) / [after](../evidence/sde3/F14-migration-after.txt)                        | `backend/tests/integration/notification-recipients.test.js`, `backend/tests/integration/backfill-notification-reads.test.js`                               |
| F9   | The demand forecast over-forecast slow movers by +287% and intermittent SKUs by +314%                                                                | **Fixed, with stated limits** (it now under-forecasts, −26% to −49%)                       | `fa093e3`, `f83936b`, `e89e281` | [before](../evidence/sde3/F9-before.txt) / [after](../evidence/sde3/F9-after.txt); backtest [before](../evidence/sde3/F9-backtest-before.json) / [after](../evidence/sde3/F9-backtest-after.json)                             | `ml-service/tests/test_forecast_volume_strata.py`                                                                                                          |
| P5   | One tenant's outbox backlog delayed every other tenant; the relay query scanned every pending event                                                  | **Fixed**                                                                                  | `a3f44a0`                       | [before](../evidence/sde3/P5-fairness-before.txt) / [after](../evidence/sde3/P5-fairness-after.txt)                                                                                                                           | `backend/tests/integration/outbox-fairness.test.js` (includes `explain()` on the real replica set)                                                         |
| P5   | Multi-tenant breaking point                                                                                                                          | **Measured** (not a gate)                                                                  | `c92ff87`                       | [ramp 1](../evidence/sde3/P5-k6-ramp-1-fresh-5-to-80.txt), [ramp 2](../evidence/sde3/P5-k6-ramp-2-after-collapse.txt), [ramp 3](../evidence/sde3/P5-k6-ramp-3-fresh-30-to-55.txt)                                             | [multitenant-ramp.md](../perf/multitenant-ramp.md)                                                                                                         |
| F4   | With no preferred supplier, an auto-reorder ranked every supplier in the org, related or not                                                         | **Fixed**                                                                                  | `6273ed8`, `96d35d7`, `6bf39c9` | [before](../evidence/sde3/F4-before.txt) / [after](../evidence/sde3/F4-after.txt)                                                                                                                                             | `backend/tests/integration/reorder-supplier-links.test.js`                                                                                                 |
| B7   | Records saved with 0 from blank fields before ADR-036                                                                                                | **Detection only** (read-only script and runbook; no data changed)                         | `6c0a7c0`                       | [before](../evidence/sde3/B7-detect-before.txt) / [after](../evidence/sde3/B7-detect-after.txt)                                                                                                                               | `backend/tests/integration/zero-value-records.test.js`                                                                                                     |
| F16  | No way to deactivate a user or reset a password                                                                                                      | **Partial**: deactivation done; reset built behind a delivery port, email is an owner task | `bfd28b2`, `6070ee5`            | deactivation [before](../evidence/sde3/F16-deactivate-before.txt) / [after](../evidence/sde3/F16-deactivate-after.txt); reset [before](../evidence/sde3/F16-reset-before.txt) / [after](../evidence/sde3/F16-reset-after.txt) | `backend/tests/integration/user-deactivation.test.js`, `backend/tests/integration/password-reset.test.js`                                                  |
| Docs | Self-assigned level ratings and the "production-grade" claim; main-only workflow in CONTRIBUTING                                                     | **Fixed**                                                                                  | `20729d9`                       | n/a                                                                                                                                                                                                                           | `npm run docs:check`                                                                                                                                       |

## What each fix does, in one line

- **F6:** rotation is conditional on the token still being live; concurrent losers are treated as reuse (family revoked). The browser serialises refreshes across tabs with the Web Locks API. No server grace window ([ADR-037](../adr/037-refresh-rotation-concurrency.md)).
- **F10:** `/healthz` (alias `/health`) is liveness only. `/ready` fails only for MongoDB or Redis and reports `ml: up|down`, `degraded` when ML is down. Render probes `/healthz`.
- **F8:** ML errors are classified. Outages retry from 1 s doubling to a 5-minute cap, 15 attempts (about 33.5 minutes); rejections (4xx) are dead-lettered at once; other errors keep the old 3 attempts.
- **B2:** handlers run `prepare` (ML, before the transaction), `run` (database only) and `afterCommit` (publish). The after-commit step is tracked in the idempotency ledger and retried on redelivery ([ADR-038](../adr/038-side-effects-after-commit.md)).
- **F14:** role filter on list, count, mark-read and catch-up; per-user `reads`; same response shape; version-guarded backfill ([runbook](../runbooks/notification-reads-backfill.md)).
- **F9:** inference scales the SKU's history to the training panel's level and back, chosen by a stratified rolling-origin backtest ([model card](../../ml-service/docs/model_cards/demand_forecast_volume_strata.md)).
- **P5:** relay pages are filled round-robin across tenants with per-tenant queries bounded by the page and backed by a new index.
- **F4:** only the preferred supplier or suppliers with a past purchase order for the product are ranked; none means a draft without a supplier and a notification asking for one.
- **B7:** `backend/scripts/audit/findZeroValueRecords.js` lists candidates per org; [runbook](../runbooks/zero-value-records.md).
- **F16:** `PATCH /api/v1/rbac/users/:id/status` revokes all sessions on deactivation; `POST /api/v1/auth/password-reset/{request,confirm}` with a hashed single-use token and a delivery port ([ADR-039](../adr/039-password-reset-delivery-port.md)).

## Contract changes (all additive)

- New endpoints: `GET /healthz`, `PATCH /api/v1/rbac/users/{id}/status`, `POST /api/v1/auth/password-reset/request`, `POST /api/v1/auth/password-reset/confirm`. `docs/openapi.json` regenerated.
- New error codes in `shared/errorCodes.json`: `SELF_STATUS_CHANGE`, `INVALID_RESET_TOKEN`.
- `/ready` may now answer `200` with `status: "degraded"`; it never did before.
- Notification responses keep their shape; `isRead`, `readAt` and `readByUserId` now describe the caller.
- New metric: `supplychainx_post_commit_failures_total{job_name}`.

## Gates

Final local run on `9651940` ([log](../evidence/sde3/final-gates-local.txt)), all green:

| Gate                                                                                                | Result    |
| --------------------------------------------------------------------------------------------------- | --------- |
| lint, typecheck, format, layer-check, docs:check, knip, circular-check, purpose:check, shared:check | pass      |
| ML `ruff check app scripts`, `mypy app`                                                             | pass      |
| Backend unit + integration (real MongoDB replica set in memory; Redis suite included)               | 824 / 824 |
| Backend concurrency suite                                                                           | 9 / 9     |
| Backend Redis suite (disposable Redis on port 6380)                                                 | 11 / 11   |
| Frontend unit                                                                                       | 300 / 300 |
| ML tests                                                                                            | 154 / 154 |

CI: run [51345951156](https://github.com/Souvik-Mukherjee58/SupplyChainX/actions/runs/51345951156) on `9651940`, all 16 jobs green: lint/typecheck/audit, backend tests with coverage floors, Redis integration, frontend tests, ML tests, backend/frontend/ML mutation, e2e, chaos, concurrency ×10, backup-restore drill, Docker build, Compose smoke, k6 smoke (PR-mode budget on a non-main branch), Prometheus rules. Earlier runs on this branch failed on gates this run then fixed: a docs citation path, evidence-JSON and test formatting, a ruff line length, knip findings, the tenant-scope fitness test and the tenant-isolation route walker. Each fix is its own commit.

Two pre-existing, intermittent local failures were seen in earlier runs of this night and passed in the final one: the 200-movement concurrency test's 60 s timeout, and a Hypothesis deadline in the ML suite. Proof that they predate this run is in [blockers.md](blockers.md). No test, threshold, coverage floor, mutation floor or k6 budget was loosened, and no lint or type suppression was added. Existing tests that encoded behaviour the instructions asked to change were adapted in setup only, with their assertions kept (decisions D2, D8 and the F8 Redis test), and one reasoned tenant-scope allowlist entry was added (D9).

## Not verified, or verified only partly

- **The chaos drill** needs the Compose stack, which was not running and was not started here. It was syntax-checked locally and passed in CI run 51321627584 (20/20 checks, [log](../evidence/sde3/F8-chaos-ci-51321627584.txt)).
- **The k6 breaking point** was measured on the e2e server on one laptop (single process, in-memory MongoDB, outbox inline). It is not a deployment capacity figure, and the cause of the cliff was not profiled.
- **DLQ replay** making its ML call outside the transaction has no dedicated test; it uses the same `prepare` functions the worker test proves.
- **Access tokens after deactivation** stay valid for up to 15 minutes (no database check on each request).
- **Password reset** cannot be completed by a user until an owner wires email, and the web app has no reset page yet.
- **Forecast intervals** were not re-measured across sales strata.
- **Live notifications** over the socket still reach every user in the org, whatever their role.

## Owner tasks added

See [OWNER-TASKS.md](../OWNER-TASKS.md), section "From the overnight SDE-3 run": email delivery, building new indexes if `autoIndex` is off, running the notification backfill, reviewing zero-value records, and deciding on retraining the demand model.

## Reproduce

From `A:\SupplyChainX` (upper-case drive letter on Windows), with `TEMP` on a disk with space:

```bash
# Static gates
npm run lint && npm run typecheck && npm run format:check && npm run layer-check && npm run docs:check
npm run knip && npm run circular-check && npm run purpose:check && npm run shared:check

# Backend (MongoDB replica set in memory), concurrency, and the Redis suite (needs a Redis)
cd backend && npx vitest run && npm run test:concurrency
REDIS_URL=redis://127.0.0.1:6380/15 npm run test:redis   # e.g. docker run --rm -p 6380:6379 redis:7.4.1-alpine

# One finding at a time (backend)
npx vitest run tests/integration/refresh-rotation-race.test.js          # F6
npx vitest run tests/integration/readiness.test.js                      # F10
npx vitest run tests/integration/ml-dependency-retry.test.js            # F8
npx vitest run tests/integration/side-effects-after-commit.test.js      # B2
npx vitest run tests/integration/notification-recipients.test.js tests/integration/backfill-notification-reads.test.js  # F14
npx vitest run tests/integration/outbox-fairness.test.js                # P5
npx vitest run tests/integration/reorder-supplier-links.test.js         # F4
npx vitest run tests/integration/zero-value-records.test.js             # B7
npx vitest run tests/integration/user-deactivation.test.js tests/integration/password-reset.test.js  # F16

# Frontend
cd ../frontend && npx vitest run tests/unit/refreshLock.test.js && npx vitest run

# ML service
cd ../ml-service && .venv/Scripts/ruff check app scripts && .venv/Scripts/mypy app
.venv/Scripts/python -m pytest tests -q -p no:cacheprovider
.venv/Scripts/python -m pytest tests/test_forecast_volume_strata.py -q      # F9
.venv/Scripts/python -m scripts.forecast_backtest --out backtest.json       # F9 backtest (needs data/raw)

# Multi-tenant ramp (P5): start the e2e server, then k6
cd ../backend && E2E_API_PORT=4300 E2E_API_RATE_LIMIT=10000000 node tests/e2e-server.js &
docker run --rm -v "$PWD/../loadtests:/scripts:ro" grafana/k6:0.55.0 run \
  -e API_BASE_URL=http://host.docker.internal:4300/api/v1 -e TENANTS=10 \
  -e STEPS=30,40,45,50,55 -e STEP_SECONDS=30 /scripts/multitenant.js
```
