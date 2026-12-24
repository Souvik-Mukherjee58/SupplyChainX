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
