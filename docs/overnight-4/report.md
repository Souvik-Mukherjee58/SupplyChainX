# Overnight 4: report (branch `build/sde3-code-95`)

Branched from `origin/main` at `5315dc6` (contains `ffdb3d2`). Every change is on `build/sde3-code-95`; nothing was pushed elsewhere, no PR was opened, no history was rewritten. Baseline: [baseline.md](baseline.md). Decisions: [decisions.md](decisions.md). Blockers: [blockers.md](blockers.md). Evidence: `docs/evidence/sde3-95/`.

## Status

| Item                                                 | Status                     | What was done                                                                                                                                                                                                                                                                                                                                                                   | Missing                                                                                                     |
| ---------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| J1 Idempotency completed in the business transaction | Fixed                      | The key record is completed inside the business write's transaction, fenced by its lease token (ADR-045, D1).                                                                                                                                                                                                                                                                   | —                                                                                                           |
| J2 Bounded contention on hot rows                    | Fixed                      | Balance rows are locked first and writers queued per row; every retry stays inside a 9 s budget, then 503 (ADR-050, D2). 200 concurrent movements on one balance: p95 14.4 s → 3.9 s, one attempt each, balance exact.                                                                                                                                                          | —                                                                                                           |
| J3 Every remaining low finding                       | Fixed                      | R4–R15, A6, F16 and the earlier lows, each test-first ([lows.md](lows.md)).                                                                                                                                                                                                                                                                                                     | —                                                                                                           |
| J4 H1 stock-gap calibration                          | Blocked (skipped for time) | Not attempted (D4). The brief allows skipping J4 only.                                                                                                                                                                                                                                                                                                                          | The whole item.                                                                                             |
| J5 First blind audit, fix every finding              | Fixed                      | 36 findings (9 medium, 27 low, no high), all fixed test-first ([audit-1.md](audit-1.md), fixes table). The only gap inside a fix: F20 has no web-app Resolve button.                                                                                                                                                                                                            | —                                                                                                           |
| J6 Second blind audit, fix high/medium, re-audit     | Partial                    | Audit 2: 18 findings (1 high, 5 medium, 12 low). The high and medium findings were fixed, except G3, which is Partial: Render storage is blocked (B1). Two lows (G14, G16) were also fixed. Audit 3 on the touched code: 0 high, 2 medium (fixed), 7 low. Audit 4 on the last fixes: 0 high, 4 medium (K1, K2, K4 fixed; K3 open), 3 low; the brief allows no further re-audit. | G3 on Render (B1); K3 (medium); audit-2 lows G7–G13, G15, G17, G18; audit-3 lows L1–L7; audit-4 lows K5–K7. |

## Audits

| Audit                 | Scope                             | High | Medium | Low | Fixed                                | Open                     |
| --------------------- | --------------------------------- | ---- | ------ | --- | ------------------------------------ | ------------------------ |
| [audit-1](audit-1.md) | Whole codebase, blind             | 0    | 9      | 27  | 36                                   | 0                        |
| [audit-2](audit-2.md) | Whole codebase, blind, new agent  | 1    | 5      | 12  | 1 high, 4 medium, 2 low (G3 Partial) | G3 (Partial), 10 lows    |
| [audit-3](audit-3.md) | Code touched by the J6 fixes      | 0    | 2      | 7   | 2 medium                             | 7 lows                   |
| [audit-4](audit-4.md) | Code touched by the audit-3 fixes | 0    | 4      | 3   | K1, K2, K4 (3 medium)                | K3 (medium), K5–K7 (low) |

**Highest open severity: medium (K3: no way to cancel a shipment; G3: Render storage blocked). No high finding is open.**

## CI

Run 51739315308 on `caebbbc` (all J6 fixes before audit 4) also passed every job.

Final run: run 51740193054 on `e74e8ab` (the last code commit), conclusion **success**. This report is a docs-only commit on top of it.

| Job                       | Result  |
| ------------------------- | ------- |
| backend-tests             | success |
| backend-redis-integration | success |
| prometheus-rules          | success |
| lint-typecheck-audit      | success |
| frontend-tests            | success |
| ml-tests                  | success |
| backend-mutation          | success |
| chaos                     | success |
| frontend-mutation         | success |
| e2e                       | success |
| backup-restore-drill      | success |
| concurrency-10x           | success |
| ml-mutation               | success |
| docker-build              | success |
| compose-smoke             | success |
| k6-smoke                  | success |

Earlier runs on this branch during J5 and J6 failed because of my own changes, and each cause was fixed rather than the gate:

- 51732728656 (`20d61ee`): F31 removed the test job handlers from a Redis worker test whose config has no `NODE_ENV`; F8's as-of-today forecast changed the week count an e2e spec seeded (D15).
- 51733687270 (`9d7c1e5`): the `*Service.js` line-coverage floor (97%) dropped to 96.92% with the new J5 service code; tests were added for the uncovered paths.
- 51738152923 (`8023c8c`): `ml-service/app/demand_forecast.py` went over the 250-line limit after G4; the helper moved to its own module.

No flaky test was observed: every failure reproduced and had a cause in the change.

## Tests

| Suite                      | Baseline | Now  |
| -------------------------- | -------- | ---- |
| Backend unit + integration | 978      | 1067 |
| Backend concurrency        | 9        | 9    |
| Frontend                   | 302      | 337  |
| ML (`pytest`)              | 205      | 229  |
| e2e (Playwright, local)    | 10       | 10   |

Every fix has a test committed before it, with failing output in `docs/evidence/sde3-95/*-before.txt` and passing output in `*-after.txt`.

## Existing tests changed, and why

- `backend/tests/unit/db-failover-bounds.test.js` (J2, D2): the budget-exhausted error is now a 503 wrapping the driver error; the label is asserted on `err.cause`. Every other assertion is kept.
- `backend/tests/integration/idempotency-lease.test.js` (J3/R10, D3): a key record without a user is refused with 422 instead of replayed; the old assertion described the defect.
- `backend/tests/unit/reorder-policy.test.js` (J3/R7): "sums days into weeks…" became "sums complete days into 7-day buckets ending yesterday"; the expected buckets drop the incomplete current week, which R7 reports as the defect. New cases were added.
- `backend/tests/integration/reorder-service-level.test.js` (J3/R6): additionally asserts the forecast is requested as of today.
- `backend/tests/integration/audit/a14-rate-limits.test.js`, `backend/tests/contracts/form-schema-parity.test.js`, `ml-service/tests/test_lead_time_quantile.py`, `ml-service/tests/test_registry_atomicity.py` (J3): new cases only.
- `frontend/tests/unit/hooks.test.jsx` (F6): the socket handler list also contains connect, disconnect and connect_error.
- `backend/tests/integration/shipments.test.js` (F9): the PO fixture moved verbatim to `tests/integration/helpers/poFixture.js`.
- `frontend/tests/unit/hookWiring.test.jsx` (F10): creating a requisition now sends an Idempotency-Key, as creating a shipment already did.
- `backend/tests/integration/analytics-and-hardening.test.js` (F15, D9): the 429 code is `RATE_LIMITED`; title and code assertion updated.
- `backend/tests/integration/tenant-isolation.test.js` (F20, G2): cross-org cases added for the new resolve and cancel routes, as its route walker requires.
- `frontend/tests/unit/hookContracts.test.jsx`, `hookWiring.test.jsx`, `hooks.test.jsx` (F21): renamed query keys; invalidation of `['procurement']` instead of `['requisitions']`.
- `backend/tests/integration/shipments.test.js` (F22, D12): a shipment delayed in transit but delivered before its expected date now counts on time (`onTimeDeliveries` 0 → 1, then 1 → 2); the old values described the defect. Lateness is still covered by `audit/f22-delayed-but-on-time.test.js`.
- `frontend/e2e/forecast.spec.js` (F8, D15): the "not enough history" case seeds one complete past week instead of one issue today; the asserted message is unchanged.
- `backend/tests/unit/procurement-statemachine.test.js`, `backend/tests/unit/domain-services.test.js` (G2, D16): CANCELLED rows and edges added; every earlier allowed and forbidden transition is asserted as before.
- `backend/tests/integration/rbac-matrix.test.js` (G16): `shipments:delete` added to the checked resource-actions.

No test, assertion, threshold, coverage floor, mutation floor, time limit, retry count or k6 budget was weakened, skipped or deleted, and no lint, type or coverage suppression was added.

## Breaking API changes

- **F9 (D8):** `POST /shipments` for a RECEIVED purchase order answers `409 INVALID_STATE`. M1 extends this to CANCELLED orders.
- **F15 (D9):** `RATE_LIMIT_EXCEEDED` is removed; every 429 answers `RATE_LIMITED`.
- **F16 (D10):** an owner's role or status cannot be changed through the API, and role changes now check the target's current role (403).
- **F20 (D11):** acknowledging an alert that is not OPEN answers 409. New: `POST /anomalies/:id/resolve`.
- **F35 (D14):** the track body's `delayHours` has no default; the carrier's default applies.
- **G2 (D16):** new CANCELLED status for purchase orders and requisitions; new `POST …/purchase-orders/:id/cancel` and `POST …/requisitions/:id/cancel`. M2: cancelling an order with a shipment on its way answers `409 IN_USE`.
- **G4 (D17):** `totalPredictedQty` covers exactly `horizonDays` for horizons that are not whole weeks.
- **G16:** `DELETE /shipments/:id` needs `shipments:delete` (owner only).
- **G3:** new error code `404 DOCUMENT_FILE_MISSING` for a document whose file is gone.
- **K1, K4:** shipment creation answers 409 if the order stopped taking shipments meanwhile; closing an order with a shipment in transit answers `409 IN_USE`.
- **R10 (D3), R13 (J3):** a pre-per-user Idempotency-Key record gets 422; `GET reorder-settings` needs `requisitions:read`.

## Decisions

D1–D18 in [decisions.md](decisions.md); blocker B1 in [blockers.md](blockers.md): J1 completion, J2 locking, R10, J4 skipped, F3 heads query, F5 replica origin, F7 pro-rating, F9, F15, F16, F20, F22, F25, F30/F35/F36, the CI follow-up D15, G2/G3 and G4.

## New mechanisms and ADRs

- ADR-050 (J2) and ADR-051 (F28, retention), new.
- Amended: ADR-006 (F5, F6), ADR-009 (F20), ADR-039 (F29), ADR-042 (F36), ADR-043 (F3, G6), ADR-045 (J1, F10), ADR-048 (R8/R9/R11/R12, F13, F15), ADR-049 (J2).

## Open items

- **K3** (medium): no API path cancels a shipment.
- **J4** (stock-gap calibration): not attempted (D4).
- **G3 on Render** (B1): needs a persistent disk or object storage.
- **Audit-2 lows not fixed:** G7 refresh-token TTL, G8 BullMQ DLQ queue cleanup, G9 analytics end-date excludes the end day, G10 delete vs first movement write skew, G11 role change not reflected in the UI until reload, G12 failed deletes silent in the UI, G13 stale fallback forecast not shown in the UI, G15 late anomaly checks include later movements, G17 track has no version or Idempotency-Key, G18 dead code.
- **Audit-3 lows not fixed:** L1 cancel-button permission naming, L2 fallback forecast lacks history status, L3 forecast week start vs scoring window, L4 open windows without sales not scored, L5 tenant-heads still scans every pending event and the poller has no overlap guard, L6 no migration for anomaly checks dead-lettered before G6, L7 no confirmation on cancel.
- **F20:** no Resolve button in the web app.
- **Audit-4 open:** K3 (medium) no API path cancels a shipment, so an order with a shipment in transit can only be cancelled or closed after delivery; K5 an order whose shipment was delivered but not received can be cancelled; K6 the receipt's shipment check would also count cancelled shipments (latent until K3); K7 supplier and warehouse deletes ignore shipments in transit.
