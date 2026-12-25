# Overnight 5: review of the branch diff (build/sde2-closeout against e652b86)

## Scope and method

- Diff `e652b86...HEAD`, limited to code: `backend/src`, `backend/scripts`, `frontend/src`, `ml-service/app`, `shared` (53 files changed in total, about 820 lines added and 120 removed). The tests that go with them were read for intent only.
- I read every hunk, then followed the changed code into the unchanged code it relies on: the shipment state machine and tx helpers, the PO and requisition transitions, receive/close/cancel in procurement, product/warehouse/supplier delete, the inventory movement flow (`resolveMovementEntities`, transfers), the realtime pub/sub relay, the frontend API client refresh lock, the notification socket, the procurement/shipment mutations, and the ML forecast point dating (`observed_weekly_series`, `_forecast_points`, `asOf`).
- Every finding below was traced end to end through the actual code path. No tests, servers or containers were run. Nothing under `docs/` was read.

## Findings

| ID | Severity | Where (file:line) | Finding | Failure scenario |
|----|----------|-------------------|---------|------------------|
| R1 | medium | backend/src/modules/shipments/cancelShipment.js:31; backend/src/modules/procurement/receiveHelpers.js:154-160 | Cancelling a shipment never checks its purchase order's state. Receipt counts a PO's delivery in the supplier stats only when the PO has no non-cancelled shipment (otherwise it waits for the shipment's own delivery). Receiving is allowed while a shipment is still in transit. So once that shipment is cancelled, the PO's delivery is never counted. Before this branch the only way out for such a shipment was DELIVERED, which counts it. The confirmation dialog (frontend/src/components/ShipmentCancelDialog.jsx:20) also says "Its purchase order can then take another shipment", which is false for a RECEIVED order. | A PO is fully received (status RECEIVED) while its shipment still shows IN_TRANSIT, so the receipt skips the delivery count. The user then cancels the leftover shipment from the Shipments page. The supplier's delivery and on-time counts permanently miss this order. The same happens if the cancel and the receipt commit concurrently: the receipt's snapshot still sees the IN_TRANSIT shipment. |
| R2 | low | backend/src/realtime/userSockets.js:92 and :111; backend/src/realtime/socket.js:171, :191 | `session:role_changed` is emitted twice to the user's sockets on the replica that made the change. `createUserSocketEvents.emit` applies the event locally and then publishes `{ userEvent }` with no `origin`. The replica's own subscriber does not drop it (the self-filter only checks `msg.origin`), so `applyUserSocketEvent` runs again and emits again. The new emit made "idempotent, so applying it twice is harmless" untrue. | An admin changes a user's role. Each of that user's open tabs receives two `session:role_changed` events and runs `reloadSession` twice: two `/auth/refresh` rotations (or one shared, depending on timing) and two `/auth/me` calls. The cost is redundant work and token rotation, not wrong state. |
| R3 | low | frontend/src/hooks/useOperationsQueries.js:49-62; frontend/src/pages/AnomaliesPage.jsx:137-141 | The new Resolve action has no `onError` and the page shows no error, so a refused resolve fails silently and leaves the row stale. Invalidation only runs `onSuccess`. Every resolve also records the hard-coded note "Resolved by manager" in the audit trail, whatever the actor's role (any role with `anomalies:acknowledge` can resolve). | Two users work the same alert: one resolves it, the other clicks Resolve on their stale list. They get a 409 INVALID_STATE that is never shown, and the row keeps showing Acknowledged with a Resolve button until something else refetches. An inventory clerk's resolution is audited as "Resolved by manager". |
| R4 | low | backend/src/modules/suppliers/service.js:118; backend/src/modules/warehouses/service.js:110 | `referenceRepository.isInUse` now also refuses when a shipment is still on its way (K7), and `shared/errorCodes.json` says so. The supplier and warehouse delete errors still say "still holds stock or is referenced by an open order". The new page-level `ActionError` now shows this text to the user. | A supplier whose only remaining link is an in-transit shipment of a RECEIVED order cannot be deleted. The page tells the user it holds stock or has an open order; neither is true, and nothing points to the shipment that needs delivering or cancelling. |
| R5 | low | backend/src/queues/deadLetter.js:103; backend/src/queues/workerJobs.js:201 | The new mirror trim (`dlqQueue.clean`) is awaited inside `recordDeadLetter`, after the DeadLetterRecord is created and the outbox event is settled. If the housekeeping call fails, the whole dead-lettering is reported as failed. | Redis errors on `clean` after `add` succeeded. `onWorkerFailed` logs "Dead-lettering a failed job failed; its outbox event will be reclaimed", but the record exists and the event is already settled, so nothing will be reclaimed. Operators get a false alarm and a wrong recovery hint, for a step that should be best-effort. |
| R6 | low | backend/src/types/events.js:59; backend/src/modules/notifications/service.js:65 | The new `shipment_cancelled` value was added to `NOTIFICATION_TYPES` (shared/domain.js) and to the model enum, but the JSDoc unions for a notification's `type` still list only the old four values. | Type-checked code that builds or switches on notification types rejects or misses `shipment_cancelled`. The runtime enum and the documented contract no longer match. |

## Counts

- High: 0
- Medium: 1 (R1)
- Low: 5 (R2, R3, R4, R5, R6)
- Highest severity: medium

## Checked and found sound

- **Shipment cancel endpoint:**
  - `shipments:update` permission, strict Zod body with a required version.
  - 404, 409 INVALID_TRANSITION and 409 CONFLICT for the expected failures.
  - The write is conditional on the version and runs in one transaction with the audit row and the notification.
  - Concurrent track and cancel: the loser gets a 409, or a write conflict and then INVALID_TRANSITION on retry.
  - Every query is org-scoped.
  - `cancelledAt`/`cancelReason` fields; `shipment_cancelled` is in the Mongoose enum.
  - Predict-delay already refuses CANCELLED.
- **Shipment cancel UI:**
  - The button only shows for LABEL_CREATED, IN_TRANSIT and DELAYED, which matches the state machine.
  - The confirmation dialog sends the row's version; errors reach the page's `actionError`.
  - Invalidation covers `shipments`, `notifications` and `procurement` (which includes the for-shipment PO list).
- **PO guard write on shipment create (`claimForShipment`):** a session is now required, and its only caller passes one. A concurrent PO cancel, close or receipt and a shipment create always write the same PO document.
- **G10 product/warehouse guard on a new stock position:** I traced the interleavings of a movement and a delete under MongoDB snapshot isolation:
  - The product write conflicts in either order.
  - If the delete committed before the movement's snapshot, the movement finds no product and gets a 404 rolled back.
  - An existing empty position is covered because delete removes empty balances in the same transaction.
  - The guard is tenant-scoped.
- **PO cancel blockers:**
  - In-transit shipments give an active-shipment refusal; DELIVERED shipments a receive-first refusal. Both are 409 IN_USE with clear messages.
  - Only OPEN orders can be cancelled, so close/receive remain the way out.
  - Both blocking states hold at any interleaving with a shipment's tracking.
  - Requisition cancel has no shipment dependency, and its permission (`requisitions:reject`) now matches the UI gate.
- **`existsForPurchaseOrder` options:**
  - `active` keeps the old semantics through `FINAL_SHIPMENT_STATUSES`.
  - `delivered` and `excludeCancelled` are used correctly.
  - The receipt delivery count now ignores cancelled shipments (except for the R1 gap).
- **Supplier/warehouse in-use check:** org-scoped `Shipment.exists`; checks run one at a time on the session.
- **Refresh-token TTL index:** no clashing index on `expiresAt`. Tokens are removed one day after expiry, so an expired token is already unusable and reuse detection is not affected.
- **Analytics inclusive end date:** applied only to a midnight-UTC date-only value; Zod rejects invalid dates.
- **Forecast accuracy windows:** the ML service dates the first point at the current week when `asOf` is sent, and both callers send it. Point dates are ISO strings per the contract. `horizon_total` covers exactly the period from the first point for `horizonDays`. Older logs fall back as before.
- **Forecast history status:** `status`/`historyWeeks` are stored in the log and served with the cached outage fallback, which is marked `stale: true`. The stale banner reads that flag.
- **Outbox poller overlap guard:** reset in `finally` on success and on error.
- **Optional `version` on tracking updates:** backward compatible (absent means unchecked). The frontend sends the row's version.
- **Anomaly feature window (`before: createdAt`):** org-scoped, and excludes the scored movement.
- **`saveBalance`:** the removed `quantity: { $gte: 0 }` filter only ever tested the stored value. `runValidators` and the schema `min: 0` still refuse negatives, after the INSUFFICIENT_STOCK check.
- **Migration script:** dry-run by default; one idempotent conditional `updateMany` limited to anomaly-check events missing the flag. That matches the model default (`true`) it overrides.
- **Role-change session reload:** `refreshAccessToken` is de-duplicated in-flight and locked across tabs. The callback ref avoids reconnecting the socket. Errors are swallowed without breaking the feed.
- **Removed `findBalances`:** no callers remain.
- **Page-level delete errors:** shown from each page's `deleteMut.error` and cleared by the next mutate.
- **Procurement confirmation dialogs:** the cancel only runs on confirm; errors reach the existing `actionError` through the shared `onError`.
