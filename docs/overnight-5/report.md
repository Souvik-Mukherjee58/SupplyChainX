# Overnight 5: report (branch `build/sde2-closeout`)

Branched from `origin/main` at `e652b86`, which contains `5d113cb`. Every change is on `build/sde2-closeout`. Nothing was pushed elsewhere, no PR was opened, no history was rewritten, and the `wip-part-b-drafts` stash is untouched.

- Baseline: [baseline.md](baseline.md)
- Scope: [open-items.md](open-items.md)
- Decisions: [decisions.md](decisions.md)
- Blockers: [blockers.md](blockers.md)
- Evidence: `docs/evidence/sde2-closeout/`

## Status

| Item                             | Status  | What was done                                                                                                                                                                                                                                                                                                                   | Commits                                                                                   | Tests                                                                                                                                                                                                                |
| -------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1 Re-audit of audit-4 fixes     | Fixed   | A new sub-agent audited K1, K2 and K4 ([audit-l1.md](audit-l1.md)): 0 high, 0 medium, 4 low (P1–P4). All four were fixed test-first (P2 in L2).                                                                                                                                                                                 | b17edd2, e73609f, 19d1ba2                                                                 | `closeout/p1-shipment-guard.test.js`                                                                                                                                                                                 |
| L2 Shipment cancellation (K3)    | Fixed   | New `POST /shipments/:id/cancel`, allowed while LABEL_CREATED, IN_TRANSIT or DELAYED. It is version-checked, audited and announced. A cancelled shipment never counts as a delivery and frees its order. The web app has a Cancel Shipment action with a confirmation step. K5, K6 and P2 were fixed alongside (D1).            | 5bfeb97, d338399, e9d46b7                                                                 | `closeout/l2-shipment-cancel.test.js`, `frontend/tests/ShipmentCancel.test.jsx`                                                                                                                                      |
| L3 Alert Resolve button (F20)    | Fixed   | Resolve action for OPEN and ACKNOWLEDGED alerts, for users who may acknowledge them. The status filter gains RESOLVED.                                                                                                                                                                                                          | 0363d98, ad40cc5, aec5d14                                                                 | `frontend/tests/AnomalyResolve.test.jsx`                                                                                                                                                                             |
| L4 Every open low finding        | Partial | G7–G13, G15, G17, audit-3 L1–L7 and K7 were fixed, each test-first. G18 is Partial: see "Open items".                                                                                                                                                                                                                           | Listed per item in [open-items.md](open-items.md)                                         | Listed per item in [open-items.md](open-items.md)                                                                                                                                                                    |
| L5 saveBalance, ADR-050, G3 docs | Fixed   | `saveBalance` drops its no-op `quantity: {$gte: 0}` filter. ADR-050 now says the per-row queue is per process and only reduces contention: correctness comes from the database row lock. The README and blockers.md (B1) say Render needs a persistent disk. G3 itself stays Open, blocked (B1).                                | 9399782, 52bee44, 2ab72f1                                                                 | `closeout/l5-save-balance-guard.test.js`                                                                                                                                                                             |
| L6 Review of the branch diff     | Fixed   | A new sub-agent reviewed the whole diff ([review.md](review.md)): 0 high, 1 medium (R1), 5 low (R2–R6), all fixed test-first. A fresh sub-agent then reviewed only those fixes ([review-fixes.md](review-fixes.md)): all six resolved, plus 2 new lows (F1, F2), both fixed test-first. The brief allows no third review (D11). | e3aa320 … 8bd3837 (R1–R6), bd2ef52, bf02e98, e30563b (F2), a7dd82f, 4bff205 (F1), 70923d9 | `l2-shipment-cancel` (R1, F2), `unit/r2-role-change-once`, `AnomalyResolve` and `unit/anomaly-refusal-reload` (R3, F1), `k7-delete-with-shipment` (R4), `g8-dlq-queue-trim` (R5), `unit/r6-notification-type-unions` |

Every fix has a test committed before it. Failing output is in `docs/evidence/sde2-closeout/*-before.txt` and passing output in `*-after.txt`.

## Open items: final state

[open-items.md](open-items.md) has one row per item, with its fix, test and commit. 36 items in all: 33 Fixed, 1 Partial, 2 Open. None is "Not a problem".

- **Fixed (33):**
  - K3, F20
  - G7, G8, G9, G10, G11, G12, G13, G15, G17
  - audit-3 L1–L7
  - K5, K6, K7
  - P1–P4
  - R1–R6, F1, F2
- **Partial: G18 (low, dead code).**
  - Removed: `inventoryRepository.findBalances`, which had no caller.
  - Kept: the cursor pagination helpers, `idempotencyStore.ensureIndexes` and `notificationService.createAndDispatch`. Existing tests call them, and removing them would mean deleting tests, which the hard rules forbid (D4; evidence `L4-G18-references.txt`).
- **Open: G3 (medium).**
  - The code is done: a missing file answers 404 `DOCUMENT_FILE_MISSING`, and Compose has an uploads volume.
  - On Render, supplier documents need a paid persistent disk or object storage, and the brief forbids buying either (blocker B1).
- **Open: J4 (skipped item, no severity).** H1 stock-gap calibration was not attempted in overnight 4, and it is not in this close-out's phases (no new work).

**Highest severity still open: medium (G3 on Render, blocked by B1).** No high finding is open. Apart from G3, every code finding is Fixed, except G18 (low, Partial).

## CI

Final run: **51771061525** on `bdff398`, conclusion **success**. That is the last commit before this report; the report itself is a docs-only commit.

| Job                       | Result  |
| ------------------------- | ------- |
| lint-typecheck-audit      | success |
| backend-tests             | success |
| backend-redis-integration | success |
| prometheus-rules          | success |
| frontend-tests            | success |
| ml-tests                  | success |
| backend-mutation          | success |
| frontend-mutation         | success |
| ml-mutation               | success |
| chaos                     | success |
| e2e                       | success |
| backup-restore-drill      | success |
| concurrency-10x           | success |
| docker-build              | success |
| compose-smoke             | success |
| k6-smoke                  | success |

Every CI run on this branch passed, including those on the L1, L2, L4 and L5 commits and on 8bd3837 and bd2ef52 (L6). No job failed and then passed on a re-run, so no flaky job is recorded.

## Tests

| Suite                                                                                     | Baseline      | Now           |
| ----------------------------------------------------------------------------------------- | ------------- | ------------- |
| Backend unit + integration (lines)                                                        | 1067 (96.75%) | 1105 (96.98%) |
| Backend concurrency                                                                       | 9             | 9             |
| Frontend                                                                                  | 337           | 366           |
| ML (`pytest`, coverage)                                                                   | 229 (98.62%)  | 229 (98.62%)  |
| Static gates (lint, format, typecheck, circular, layer, docs, shared, knip, dup, purpose) | all pass      | all pass      |

Local evidence for these numbers is in `final-gates.txt` and `final-tests.txt`. The e2e, mutation, chaos and k6 suites ran in CI (above).

## Existing tests changed, and why

- `frontend/tests/unit/procurement-cancel-buttons.test.jsx` (audit-3 L1): the requisition Cancel cases also pass `canRejectReq`, the permission the cancel endpoint needs. Every assertion is unchanged.
- `frontend/tests/unit/hookWiring.test.jsx`: new cases only ('cancel shipment', 'resolve anomaly', 'track shipment with its version'). In L6/R3, the resolve case added in L3 expects body `{}` instead of the hard-coded note.
- `frontend/tests/unit/hookContracts.test.jsx` (L2): the missing-callbacks test also runs `useCancelShipmentMutation`.
- `backend/tests/integration/tenant-isolation.test.js` (L2): a cross-org case for `POST /shipments/:id/cancel`, as its route walker requires.
- `backend/tests/unit/user-socket-events.test.js` (L6/R2): the published user event also carries `origin`, and the payload assertion includes it. This makes the test stricter; nothing was removed.
- Tests created earlier on this branch were extended in L6:
  - `l2-shipment-cancel` (R1, F2 cases; the receipt request moved into a `receiveAll` helper with K6's assertions unchanged)
  - `k7-delete-with-shipment` (R4 message assertions)
  - `g8-dlq-queue-trim` (R5 case)
  - `AnomalyResolve` (R3, F1 cases)
- `docs/quality/mutation-survivors.md` (G11): one equivalent mutant documented. This is not a test or threshold change.

No test, assertion, threshold, coverage floor, mutation floor, time limit, retry count or k6 budget was weakened, skipped or deleted. No lint, type or coverage suppression was added.

## Breaking API changes

None of the existing request or response shapes changed. These behaviour changes, all deliberate, could affect a client:

- **K5 (L2):** cancelling a purchase order that has a delivered but unreceived shipment now answers `409 IN_USE`. P2 changes the message for an order with a shipment on its way: it now says to cancel the shipment first.
- **K7 (L4), R4 (L6):** deleting a supplier or warehouse with a shipment in transit now answers `409 IN_USE`, and the message names that reason.
- **G9 (L4, D5):** a date-only analytics `endDate` now includes that whole day.
- **audit-3 L3 and L4 (D8):** the forecast-accuracy numbers change: open windows are scored, over the period the forecast covers.

These are additive:

- `POST /shipments/:id/cancel` (its 409s include R1/F2's `INVALID_STATE` for a fully received order)
- the optional `version` on `POST /shipments/:id/track` (D6)
- the `shipment_cancelled` notification type
- the `session:role_changed` socket event (G11)
- the `stale` flag shown in the forecast UI (G13)

## Decisions made without the owner

D1–D11 in [decisions.md](decisions.md):

- **D1:** the shipment cancel design.
- **D2:** the audit-3 L6 backfill is a dry-run-by-default operator step.
- **D3:** creators do not cancel their own drafts; the web app's requisition Cancel needs `requisitions:reject` (audit-3 L1).
- **D4:** G18 Partial.
- **D5:** the G9 midnight rule.
- **D6:** G17's version is optional.
- **D7:** the G10 movement guard.
- **D8:** the accuracy KPI change.
- **D9:** a shipment of a received order is not cancelled (R1).
- **D10:** resolve sends no note (R3).
- **D11:** a finished order's stray shipment may be cancelled, and F1/F2 rely on tests and gates because no third review is allowed.

Blocker B1 in [blockers.md](blockers.md): Render persistent storage for G3.
