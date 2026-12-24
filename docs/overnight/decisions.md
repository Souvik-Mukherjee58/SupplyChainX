# Overnight run: decisions

Each decision taken without the owner, unattended: what, why, and the alternatives considered.

## D0. Test infrastructure

- **What:** the Redis integration suite runs against a disposable `redis:7.4.1-alpine` container on port 6380 (`docker run --rm`, no volume), database 15.
- **Why:** the Compose stack is not running, and nothing may touch its data.
- **Alternatives:** starting the Compose stack (it would create or reuse its volumes); skipping the Redis suite (it would leave the queue claims unproven).

## D1. F6: two tabs refreshing at once (ADR-037)

- **What:** the server rotates a refresh token only if it is still live; concurrent losers are handled as reuse (family revoked, `401 TOKEN_REUSE_DETECTED`). The browser serialises refreshes across tabs with the Web Locks API (`navigator.locks`, lock `supplychainx-auth-refresh`); without the API it refreshes unlocked.
- **Why:** the instruction was "loser treated as reuse per existing policy", which would log out a user whose two tabs refresh together. A cross-tab lock removes that case without weakening reuse detection. The owner's earlier decision ruled out a server grace window without a separate security justification.
- **Alternatives:** BroadcastChannel alone (the owner's earlier wording) cannot provide mutual exclusion, so it does not prevent the race; it is recorded in ADR-037 as an optional later optimisation. Server grace window: rejected (accepts a stolen parent during the window).

## D2. F10: which probe each platform uses

- **What:** `/healthz` is liveness (no dependency checks); `/health` stays as an alias so existing probes, nginx, the uptime workflow and the smoke script keep working. `/ready` fails (503) only for MongoDB or Redis; the ML service is reported as `ml: up|down`, and `down` makes the status `degraded` with 200. Render's `healthCheckPath` for the API moves to `/healthz`, because Render restarts instances whose check fails. Compose and the Dockerfile `HEALTHCHECK` keep `/ready`, because there it only orders startup (`depends_on: service_healthy`) and restarts nothing. The Compose API waits for ML to start, not to be healthy. The worker still waits for a healthy ML service at startup, since CI's compose smoke test drives a worker round trip immediately.
- **Why:** a readiness failure on ML removed the whole API from rotation, although stock, procurement and auth do not need ML.
- **Alternatives:** rename `/health` outright (breaks existing probes and contracts); keep ML in readiness with a longer timeout (still couples API availability to ML). `scripts/smoke-deploy.mjs` still requires `ready` (not `degraded`) after a deploy, so a deploy with ML down is flagged; this is deliberate.
- **Existing test kept:** `failure-injection.b5.test.js` "B6 /ready reflects ..." passes a custom check that throws on ML; it still holds for that input and was not changed.

## D3. F8: retry window for ML outages

- **What:** a per-error BullMQ backoff strategy (`backend/src/queues/retryPolicy.js`), registered on the worker and made the workflow queue's default. `DependencyError` (new, `backend/src/utils/errors.js`) carries `retryable`. Outages (`retryable: true`) back off 1 s doubling to a 5 minute cap, 15 attempts, 2011 s (about 33.5 min) in all. Rejections (`retryable: false`, ML 4xx other than 408/429) fail at once and are dead-lettered. Other errors keep the old defaults (3 attempts, 500 ms exponential). Jobs with an explicit backoff keep BullMQ's built-in behaviour.
- **Why:** an ML outage longer than about 1.5 s dead-lettered every anomaly check, which then needed a manual replay. Half an hour covers a restart or a redeploy of the ML service; longer outages still land in the existing DLQ.
- **Reuse:** BullMQ's own retry and the existing DLQ path, not a new mechanism, so no ADR. The reorder workflow already falls back to history when ML fails, so it needs no retry.
- **Trade-off:** while an anomaly check is retrying, its outbox row stays DISPATCHED, so later anomaly checks for the same product and warehouse wait (per-aggregate ordering, ADR-029). Reorders use a different aggregate key and are not held up (existing test `anomaly-does-not-block-reorder.test.js`).
- **Unverified locally:** the chaos drill needs the Compose stack, which was not running and must not be started here. The script was syntax-checked (`bash -n`); the CI `chaos` job runs it on push.
- **Alternatives:** a much larger attempt count on the existing exponential backoff (unbounded growth, no fail-fast for validation errors); a separate retry queue (new mechanism, would need an ADR).

## D4. B2: how side effects leave the transaction (ADR-038)

- **What:** workflow handlers are split into `prepare` (ML, before the transaction), `run` (database only) and `afterCommit` (publish). The after-commit step is tracked in the existing idempotency ledger (`ProcessedJob.postCommit`: PENDING then DONE), and a redelivery retries only that step.
- **Why:** the instructions asked for publish after commit "via outbox or post-commit step keyed by stable id", reusing existing mechanisms. The ledger already decides what a redelivery does, so recording the pending step there is the smallest change. A per-notification outbox event would sit undispatched in single-process mode and trip the outbox-lag alert.
- **Alternatives:** outbox event per notification; publish after commit without a record (loses the notification on failure or crash).
- **Not covered by a dedicated test:** that the DLQ replay makes its ML call outside the transaction. The code path is the same `prepare` functions the worker test proves; existing DLQ replay tests still pass.

## D5. F14: recipients and per-user read state

- **What:** list, unread count, mark-read, mark-all-read and the socket catch-up filter on `recipientRoles` containing the caller's role. Read state is a per-user `reads` array on the notification. The response shape is unchanged: `isRead`, `readAt` and `readByUserId` now describe the caller. Marking read something not addressed to your role is 404, so its existence is not revealed. The old org-wide fields are still written as "read by at least one user (last reader)" for anything reading the raw document; no response uses them. A version-guarded backfill (`backfillNotificationReads.js`, dry run by default) gives every user who can still see a legacy-read notification their own read, so nobody's view changes.
- **Why:** an array on the notification keeps one query per list, and the number of readers is bounded by the org's users. Keeping the response shape avoids a contract version bump and frontend change.
- **Alternatives:** a separate `notification_reads` collection (a join on every list); migrating legacy reads only for the last reader (everyone else would see years of old alerts as unread).
- **Not done (partial):** live socket broadcasts still go to the whole org room. Only the list, the count and the catch-up honour roles. Role rooms would need a socket protocol change; recorded for the report.

## D6. F9: forecast scale across sales volumes

- **What:** at inference, the SKU's weekly history is scaled to the training panel's average level, the model forecasts there, and the forecast (and feature contributions) are scaled back (`ml-service/app/demand_forecast.py::level_scale_for`). No retraining; the registered artifact is unchanged.
- **Why:** the stratified rolling-origin backtest (`ml-service/scripts/forecast_backtest.py`) showed the served model over-forecasting slow movers by +287% and intermittent SKUs by +314%. Among the candidates, normalisation by the SKU's mean weekly level had the best WAPE and MASE in every stratum and beat both baselines.
- **Alternatives:** normalising on the last 8 weeks (more under-forecast); routing low-volume and intermittent SKUs to a moving average (worse accuracy everywhere); retraining on all strata (changes the registered artifact and needs an owner promotion decision, so not done unattended).
- **Honest limits** (in the model card): the fixed model under-forecasts (about −26% to −49% bias in a window that runs into the pre-Christmas peak), is only modestly better than an 8-week moving average, and is measured on one dataset.
- **Fixture:** 160 real weekly series (40 per stratum, UCI Online Retail II, CC BY 4.0) are committed as `ml-service/tests/fixtures/forecast_strata.json` (about 300 KB), because the dataset itself is not in git and CI must run the regression test.

## D7. Phase 5: fair relay and where the load test ran

- **What:** the outbox relay serves tenants round-robin, oldest head first, with per-tenant queries bounded by the page size and backed by a new index `{ status, orgId, createdAt, _id }` (asserted with `explain()`). The multi-tenant k6 ramp ran against the disposable e2e server on this laptop, not the Compose stack.
- **Why:** before, a page held the globally oldest events, so one tenant's backlog could delay every other tenant for many polls, and the query scanned every PENDING event. The Compose stack was not running and must not have its volumes touched (D0).
- **Alternatives:** one aggregation with `$topN` per tenant (still scans every PENDING event); keeping a rotation cursor in memory (lost on restart, and unfair across several relays).
- **Index:** the existing outbox indexes are kept; the new one is additive. It is created by Mongoose on startup (`autoIndex`); in production it should be built before deploy if `autoIndex` is off.
- **Breaking point:** recorded in `docs/perf/multitenant-ramp.md` (SLO met at 40 iterations/s, about 120 req/s; breached at 45). The strict k6 gate is unchanged.

## D8. F4 tail: which suppliers an auto-reorder may pick

- **What:** an auto-reorder ranks only suppliers linked to the product: its preferred supplier and any supplier with a past purchase order for it, if active. With none, the draft has no supplier, the notes say so, and the notification asks for a supplier to be assigned before approval.
- **Why:** with no preferred supplier, the reorder ranked every active supplier in the org, so a valve could be ordered from the best-rated fabric supplier.
- **Existing tests adapted (assertions unchanged):** three tests relied on that behaviour. `procurement-approval-rules.test.js` ("falls back to the best-ranked active supplier when the preferred one is inactive", "reduces the suggested quantity by what open purchase orders will still deliver") and `workflowA-notifications-socket.test.js` (supplier ranking) now give the suppliers they expect to be chosen a closed past purchase order of the product in setup. Every expectation is unchanged.
- **Alternatives:** matching on supplier category (too weak: a category is not a supply relationship); adding a product-supplier catalogue (a new model and UI, out of scope overnight).

## D9. F16 (partial): deactivation and password reset

- **Deactivation:** `PATCH /api/v1/rbac/users/:id/status` reuses the `users:update_role` permission (only the owner has it), so the shared permission matrix does not change. It acts only on lower roles, never on oneself. It revokes all refresh tokens in the same transaction. The access token already issued stays valid for at most 15 minutes, because access tokens are not checked against the database. The cached `tokenVersion` check the owner approved earlier (B3) would close that window, but it was not in this run's scope.
- **Password reset:** built behind a delivery port like invitations (ADR-039). The default delivers nothing, so the feature is safe but incomplete until an owner wires email. Recorded as an owner task.
- **Allowlist:** one entry added to the tenant-scope fitness test, `auth/repository.js:PasswordResetToken.findOne`, with the same reason as the existing refresh-token lookup: the row is found by the hash of a secret only its holder has. Every other new query is org-scoped.
- **Alternatives:** a new `users:deactivate` permission (a matrix and contract change); admin-set temporary passwords (the admin learns the password).
