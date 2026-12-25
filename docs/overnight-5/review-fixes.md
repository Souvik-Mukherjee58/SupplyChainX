# Overnight 5: review of the L6 fixes (2ab72f1..HEAD)

## Scope and method

- Diff `2ab72f1..HEAD`. Code in scope: `backend/src` (cancelShipment, shipmentGuard.repository, supplier and warehouse services, deadLetter, workerJobs, userSockets, types/events, notifications/service), `frontend/src` (useOperationsQueries, AnomaliesPage) and `shared/domain.js`. I read the tests that go with them for intent only. The only file under `docs/` I read was `docs/overnight-5/review.md`, for findings R1 to R6.
- I followed each fix into the unchanged code it relies on:
  - the receipt path (`receiveHelpers.persistReceiptAndAudit`, delivery count A5/F9);
  - PO close and cancel guards (`purchaseOrderService.closePurchaseOrder`, `cancelService`);
  - the PO transitions and `OPEN_PO_STATUSES`;
  - shipment create (`shipmentTxHelpers`, the other `claimForShipment` caller);
  - the shipment state machine;
  - `withTransaction` retry rules (TransientTransactionError and WriteConflict 112);
  - the Redis relay (`relayNotificationMessage`, `routeRelayedMessage`);
  - every `userSocketEvents.emit` caller and its local `invalidateTokenState`;
  - `referenceRepository.isInUse` and `shared/errorCodes.json`;
  - `onWorkerFailed`;
  - the anomaly resolve schema;
  - `apiRequest` body handling;
  - `ActionError`.
- I traced concurrency under MongoDB 7.0 snapshot isolation for these pairs: cancel and receipt, cancel and shipment create, cancel and PO close.
- No tests, servers or containers were run.

## Per finding

- **R1: resolved, yes.** In the same transaction, the cancel now writes the order, on condition that it is still OPEN or PARTIALLY_RECEIVED. So:
  - A cancel after a full receipt is refused with 409.
  - A cancel concurrent with a receipt is a write conflict on the PO document. Whichever side retries re-reads the PO: the cancel is refused, or the receipt sees the cancelled shipment and counts the delivery itself.
  - The dialog text "can then take another shipment" is now true for every cancel that succeeds.
- **R2: resolved, yes.** The published user event now carries `origin: REPLICA_ID`, and the relay drops its own copy. The relay's `invalidateTokenState` no longer runs on the replica that made the change. Every caller already calls it locally before `emit` (userStatus.js:172/184, sessionService.js:21, passwordResetService.js:122). No Socket.IO cluster adapter is in use, so each replica emits only to its own sockets.
- **R3: resolved, yes.**
  - Both hooks invalidate `['anomalies']` on error.
  - The page shows the refusal through `ActionError`.
  - Resolve sends `{}`. The schema has `notes` as optional, and the audit then records `''` as the note.
  - The new display has a stale-message issue (F1).
- **R4: resolved, yes.** The supplier and warehouse IN_USE messages now name the K7 shipment case, matching `isInUse` and `errorCodes.json`.
- **R5: resolved, yes.** A failure of `dlqQueue.clean` is caught and logged as a warning, with `queueName`. The logger is passed through `handleWorkerFailure`, then `sendToDlq`, then `recordDeadLetter`. That is the only caller. The record and the settled outbox event are kept, and no false "will be reclaimed" error is logged.
- **R6: resolved, yes.** `NOTIFICATION_TYPES` carries a literal tuple `@type`, so `NotificationType` is the exact five-value union, `shipment_cancelled` included. No other hand-written list of notification types remains in `backend/src`, `frontend/src` or `shared`.

## New findings

| ID  | Severity | Where                                                 | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Failure scenario                                                                                                                                                                                                                                                                                                              |
| --- | -------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | low      | frontend/src/pages/AnomaliesPage.jsx:171              | The banner shows `resolveMut.error ?? ackMut.error`. Each mutation clears its own error only when that same mutation runs again. A refusal from one action therefore stays on screen after the other action succeeds. A resolve error also hides any later acknowledge error, because it comes first in the `??` chain.                                                                                                                                                                                                                                                                                                                                  | A user clicks Acknowledge on a stale row and gets "409 INVALID_STATE", which is shown. They then resolve a different alert, and that succeeds. The red banner still shows the old acknowledge refusal next to a list that reflects the successful resolve. It stays until they acknowledge something again or leave the page. |
| F2  | low      | backend/src/modules/shipments/cancelShipment.js:36-47 | The new guard refuses whenever the order is outside OPEN or PARTIALLY_RECEIVED, not only when it is RECEIVED. The message always says "the goods have arrived, so mark the shipment delivered instead". For a CLOSED or CANCELLED order that still has a live shipment, that is wrong. Such orders are possible only in data from before the K4 close guard or the G2 cancel guard, because the current guards prevent them. For such a shipment, a cancel is now impossible, and the only exit is DELIVERED. DELIVERED increments the supplier's delivery stats for an order that was closed or cancelled. That is the outcome K4 was meant to prevent. | On an order closed before K4, a shipment is still IN_TRANSIT. The user tries to cancel it and is told the goods have arrived (they have not). Following the hint and marking it delivered counts a delivery for the closed order in the supplier's stats.                                                                     |

## Counts

- High: 0
- Medium: 0
- Low: 2 (F1, F2)
- Findings R1 to R6: all 6 resolved
