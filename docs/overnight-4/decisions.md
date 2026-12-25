# Overnight 4: decisions

Decisions taken without the owner: what, why, and the alternatives.

## D1. J1: how a key is completed inside the business transaction

- **What:** the middleware puts a completion on the request: `transactionalCompletion(res, statusCode)`. Each of the five endpoints that take a key passes it to its service, and the service calls it as the last step of its transaction with the value the controller sends. The completion writes `COMPLETED`, the status code and the exact response envelope using the transaction's session. Its filter includes the lease token, so after a takeover nothing matches; it throws `409 IDEMPOTENCY_IN_PROGRESS` and the original transaction aborts. The endpoints are inventory movements, create requisition, convert to PO, receive goods and create shipment.
- **Why explicit wiring:** a hidden async context would make "which writes are idempotent" invisible at the call site. Five services gain one optional parameter, and a test checks that each endpoint completes in its transaction.
- **Body equality:** `successBody` is the envelope builder behind `sendSuccess`. The stored body is built by the same function, from the same value and request id, that the controller then sends.
- **Handlers without a transaction:** none of the five lacks one. The non-transactional path (complete when answering, with background retries, review R2) stays for handlers that do not run a transaction, and is covered by `idempotency-settle.test.js`.
- **API:** unchanged. A request whose key was taken over now gets `409 IDEMPOTENCY_IN_PROGRESS` and its write is rolled back. Before, its write committed as a duplicate.

## D2. J2: lock first and queue per row, instead of `$inc` in a pipeline

- **What:**
  - A movement locks its balance row first, with one atomic `findOneAndUpdate` (`$inc revision`). It computes the valuation in the domain code and writes it with a guarded `updateOne` (`revision`, `quantity >= 0`, `orgId`).
  - Movements on one row queue in-process (FIFO per row) around the transaction.
  - Every retry, write conflicts included, must fit the 9 s budget; a spent budget is a retryable 503.
- **Why:** the brief suggested atomic `$inc` with a guard so that conflicts become rare. In a MongoDB transaction, two writers of one document conflict whatever the operator, so `$inc` alone does not reduce conflicts. Putting the valuation in a pipeline would duplicate the BigInt half-up rounding with different rounding. The measurement (ADR-050) showed the cost came from stale snapshots and idle backoff gaps, and these changes address both. The single conditional write with a guard is kept: the final write is guarded.
- **Measured:** p50, p95 and max went from 10.6, 14.4 and 16.0 s to 2.4, 3.9 and 4.0 s. Attempts went from 20–50 to 1, and the balances are exact.
- **Schema:** `InventoryBalance` gains `revision` (default 0). It is additive and not exposed as an input.
- **Existing test changed:** `backend/tests/unit/db-failover-bounds.test.js` ("a transaction that keeps failing transiently stops at its budget"). That test was written in overnight 3. When the budget runs out the error is now the 503 that wraps the driver's error, so the label is asserted on `err.cause`. Every other assertion is kept (elapsed time, retried, aborted each attempt).

## D3. J3/R10: a pre-per-user key record gets 422, not a replay

- **What:** an Idempotency-Key record with no `userId` (written before H2) is neither replayed nor taken over; the request gets `422 IDEMPOTENCY_KEY_CONFLICT`, asking for a new key.
- **Why:** whose record it was cannot be known. Replaying it could return one user's response to another (R10). Ignoring it could run a pre-deploy request twice. Refusing it does neither.
- **Existing test changed:** `backend/tests/integration/idempotency-lease.test.js`, "a record written before keys were per user still replays within the org". It now asserts the opposite: a 422 for both users, no replay header, still one movement. The old assertion described the behaviour R10 reports as the defect.

## D4. J4 skipped for time

- **What:** J4 (calibrating the service-level quantile per stratum on calibration weeks to close the 0.5–3.5% stock gap) was not attempted before J5 and J6.
- **Why:** the brief allows skipping J4 only, and the two whole-codebase blind audits (J5, J6) are the acceptance test for this run and may need substantial fixes. If time remains after J6, J4 is attempted then. Otherwise it stays open, and the stock gap recorded in overnight 3 (ADR-044) is unchanged.

## D5. J5/F3: blocked tenants are skipped by the heads query, not parked with a new status

- **What:** the relay's tenant-heads aggregation ignores PENDING events that wait behind a DISPATCHED or DEAD_LETTER event of their aggregate. Nothing is stored. A stored `PARKED` status was implemented first and dropped.
- **Why:** the existing ordering and starvation tests require blocked events to stay `PENDING` and to become dispatchable as soon as the blocker is COMPLETED, by any path. A stored status would need a release on every path that completes a dead letter.

## D6. J5/F5: HTTP notifications are emitted locally and published with a replica origin

- **What:** `deliverNotification` emits on this replica and publishes with `origin: REPLICA_ID`. Subscribers skip their own messages.
- **Why:** publishing only, with no local emit, would lose live delivery on the raising replica whenever its subscriber is down. Emitting and publishing without an origin would deliver twice on that replica.

## D7. J5/F7: open forecast windows are pro-rated, not excluded

- **What:** a forecast whose window has not ended is scored against `totalPredictedQty × elapsed / window`.
- **Why:** excluding open windows would contradict `analytics-and-hardening.test.js`, which scores a just-made forecast. Pro-rating fixes the like-for-like comparison and keeps that test as it is. It assumes demand spreads evenly over the window, the same assumption the stored total already makes.

## D8. J5/F9: no shipment for a RECEIVED purchase order (API change)

- **What:** `POST /shipments` for a PO in status RECEIVED now answers `409 INVALID_STATE`, as CLOSED already did. Each PO records `deliveryCounted`, so a delivered shipment that is deleted later does not let the receipt count the same delivery again. Deleting a delivered shipment stays allowed, because `service-coverage.f6.test.js` asserts it.
- **Breaking API change:** yes, for clients that created shipments for POs that were already fully received. Such a shipment could only double-count the delivery.

## D9. J5/F15: every 429 answers RATE_LIMITED (API change)

- **What:** the API limiter (per IP and per user) now answers `429 RATE_LIMITED`, the code the auth limiters already used. `RATE_LIMIT_EXCEEDED` is removed from `shared/errorCodes.json` and from `docs/openapi.json`.
- **Why `RATE_LIMITED`:** three existing tests (`auth.test.js`, `a14-rate-limits.test.js`, `integration-redis/auth-limits-shared.test.js`) assert it, against one for the other code. It is also the code of the `RateLimitError` class.
- **Breaking API change:** yes. A client that matched `RATE_LIMIT_EXCEEDED` must match `RATE_LIMITED`. The status (429) and the `Retry-After` and `X-RateLimit-*` headers are unchanged. The web app matches neither code.
- **Existing test changed:** `analytics-and-hardening.test.js`, "enforces per-user and per-IP rate limiting…". The title and the code assertion now say `RATE_LIMITED`. The limits and the status are asserted as before. The `docs/security.md` reference was updated to match.

## D10. J5/F16: an owner's role and status cannot be changed through the API

- **What:** changing a user's role or status now checks the target's current role. Only users of a lower role than the actor can be changed, and an owner never, even by another owner. Owners can still invite owners.
- **Why:** this matches the existing comment ("an owner cannot be deactivated") and closes the co-owner takeover. Removing an owner becomes an operator task, not an in-app action. Two narrower alternatives were rejected. "Protect only the founding owner" needs a founder record the model does not have. "Never leave the org without an owner" still lets one owner remove another.
- **API change:** a request that changes an owner, or a user of a role equal to or higher than the actor's, now gets `403 FORBIDDEN`. Before, the role change checked only the new role.

## D11. J5/F20: anomaly alerts get a one-way lifecycle and a resolve endpoint

- **What:** acknowledging works only on an OPEN alert (otherwise `409 INVALID_STATE`), so the first acknowledger and their notes are kept. The new `POST /api/v1/anomalies/:id/resolve` (permission `anomalies:acknowledge`, same body as acknowledge) moves an OPEN or ACKNOWLEDGED alert to RESOLVED and records `resolvedBy` and `resolvedAt`. Nothing moves an alert back.
- **API change:** additive (one new route, two new fields). Acknowledging an alert that is not OPEN used to answer 200 and re-stamp it. It now answers 409.
- **Not done:** the web app has no Resolve button yet. The status is reachable through the API only. This is recorded as an open item.
- **Existing test changed:** `tenant-isolation.test.js` gains a cross-org case for the new route, which its route walker requires.

## D12. J5/F22: on time is decided by the delivery date alone

- **What:** a delivery counts as on time for the supplier when it arrives on or before the shipment's expected date, as it stands at delivery. A delay flagged in transit that was made up no longer counts against the supplier. A delay prediction is still scored "delayed" if the shipment was flagged delayed at any point or arrived late.
- **Existing test changed:** `shipments.test.js`, "creates shipment, tracks … updates supplier metrics on delivery". The shipment is flagged delayed (ETA +72 h) and then delivered at once, before its expected date. The test expected `onTimeDeliveries` 0, then 1 after a second on-time delivery. It now expects 1, then 2. The old values described exactly the behaviour F22 reports as the defect. A late delivery (expected date moved into the past by a PATCH) is now covered in `audit/f22-delayed-but-on-time.test.js` and still counts late.

## D13. J5/F25: the ML service has no default internal token

- **What:** `ML_INTERNAL_TOKEN` defaults to empty in `ml-service/app/config.py`, and an empty token refuses every inference call (401).
- **Kept:** `docker-compose.yml` still passes `${ML_INTERNAL_TOKEN:-dev-internal-ml-token}` to both the API and the ML service. That file is the local-development stack, and the fallback keeps `docker compose up` working without a `.env`. A deployment that does not set the variable now gets a closed ML service instead of an open one.

## D14. J5/F30, F35, F36: smaller choices

- **F30:** deleting a product or warehouse now removes its zero-quantity balances, so the list query stays an indexed `find` rather than a join over every balance. Orphan balances left by deletes before this change are not cleaned up automatically. `db.inventorybalances.deleteMany({ quantity: 0, productId: { $nin: <existing ids> } })` removes them.
- **F35:** the track schema no longer defaults `delayHours` to 48 (OpenAPI regenerated). Each carrier applies its own default (Priority Air 24 h, others 48 h). The web app's Delay button still sends an explicit 48, which an existing page test asserts, so delays raised from the UI stay 48 h whatever the carrier.
- **F36 (dashboard):** an invalidation writes a generation marker (`scx:dash-gen:<org>`). A summary is written back only if the marker is unchanged since before it was computed. The check and the write are two Redis calls, so a window of microseconds remains, against the whole aggregation before. A WATCH/MULTI transaction would close it, but the cache client is shared and best-effort. The cache TTL (15 s) still bounds any staleness.

## D15. J5 follow-up after CI run 51732728656

- **F31:** the test-only worker handlers are left out when `NODE_ENV` is `production`, rather than kept only under `test`. The Redis worker test (`integration-redis/bullmq.kill.test.js`) starts a worker with a config holding only `REDIS_URL`. `process.env` cannot be read outside `config/env.js` (lint rule), and a production config always carries `NODE_ENV` (`loadConfig` validates it). Development keeps the handlers, so they are no risk in production.
- **F8 and the forecast e2e spec:** since the interactive forecast is made as of today, it counts complete weeks only; an issue made this week sits in the incomplete current week. `frontend/e2e/forecast.spec.js` ("a SKU without enough history is explained…") issued once today and expected "(1 week; at least 2 needed)". With one issue today the SKU has 0 complete weeks. The setup now issues twice and ages them a week apart with the existing `__e2e/age-issue-history` endpoint, giving one complete week. The asserted message is unchanged.

## D16. J6/G2 and G3

- **G2 (API change, additive):** CANCELLED is a new status for purchase orders (from OPEN, i.e. with no receipts) and requisitions (from DRAFT or APPROVED). The new routes `POST /procurement/purchase-orders/:id/cancel` (permission `purchase_orders:close`) and `POST /procurement/requisitions/:id/cancel` (permission `requisitions:reject`) take `{ version }`. The web app shows Cancel PO and Cancel buttons. Closing an OPEN order with no receipts is still refused, as the existing test requires: a cancel is a separate, explicit action. A cancelled document is not open, so it no longer counts as stock on order and no longer blocks deletes. Cancelling needs no separation of duties: it approves nothing.
- **G3:** a missing document file answers `404 DOCUMENT_FILE_MISSING` (new error code). The production Compose file gives the API a named uploads volume. Render storage is blocked (B1), so G3 is Partial.
- **Existing tests changed:** the two transition-table unit tests (`procurement-statemachine.test.js`, `domain-services.test.js`) gained the CANCELLED rows and edges; every earlier allowed and forbidden pair is asserted as before. `tenant-isolation.test.js` gained cases for the two new routes.

## D17. J6/G4: the forecast total covers exactly the horizon

- **What:** `totalPredictedQty` from the ML forecast is now the demand over exactly `horizonDays`: the full weeks, plus the share of the last week inside the horizon (for example, 3/7 of week 2 for a 10-day horizon). The weekly points are unchanged. The UI label ("Next N days") and accuracy scoring (over `[createdAt, createdAt + horizonDays]`) were already written for this meaning.
- **API change:** the value of a field changes for horizons that are not whole weeks; its name and type do not. Horizons of 7, 14, 21 or 28 days return the same totals as before.

## D18. J6/audit-4: a shipment writes its order; K3 left open

- **What:** creating a shipment increments `shipmentGuard` on its purchase order, conditional on the order being OPEN or PARTIALLY_RECEIVED (`procurement/shipmentGuard.repository.js`). A cancel, close or full receipt of the same order also writes that document. Two concurrent transactions therefore conflict, and the retry re-reads the order, instead of both committing on stale reads (K1, K2). The guard is a separate counter, not the order's `version`, so clients holding the order's version are not invalidated by a new shipment. Closing an order with a shipment in transit answers `409 IN_USE` (K4).
- **Not done:** a shipment cancel action (K3). It needs a new track action, its effect on supplier stats and delay predictions, and UI. Without a further audit round allowed by the brief, it is left open rather than added unreviewed.
