# Overnight 5: decisions made without the owner

## D1. L2: what cancelling a shipment means

- **From which statuses:** LABEL_CREATED, IN_TRANSIT and DELAYED, the statuses the existing state machine (`shipmentStateMachine.js`) already allowed to move to CANCELLED. OUT_FOR_DELIVERY is refused: on the last leg the goods are being handed over, and a cancel there could contradict a delivery that is already happening. DELIVERED and CANCELLED are final. A refused cancel answers `409 INVALID_TRANSITION`; a stale version `409 CONFLICT`.
- **Endpoint and permission:** `POST /api/v1/shipments/:id/cancel` with `{ version, reason? }`, permission `shipments:update` (the roles that track shipments). Deleting stays owner-only (`shipments:delete`); a cancel keeps the shipment's history.
- **Effect on the purchase order:** none on its quantities (a shipment carries no quantities; only receipts change them). With no other shipment on its way, the order can take another shipment, be cancelled, or be closed.
- **Supplier delivery stats:** a cancelled shipment is never a delivery, on time or late: stats are recorded only on delivery, and a cancelled shipment can no longer be delivered. A full receipt of an order whose shipments were all cancelled counts the delivery on the receipt (K6), because a cancelled shipment delivered nothing.
- **Delay predictions** made for a cancelled shipment stay unevaluated: they had no outcome. Accuracy counts only evaluated predictions.
- **Audit and notification:** `shipment.cancel` audit row; a `shipment_cancelled` notification (new, additive type) to the shipment alert roles, delivered live like other shipment notifications.
- **Cancel versus deliver at once:** both are version-checked writes of the shipment in a transaction, so exactly one commits; the other gets 409 (`CONFLICT` or `INVALID_TRANSITION` after its retry re-reads the final status).
- **Cancelling an order (P2, K5):** with a shipment on its way, the 409 now says to cancel the shipment first. With a delivered shipment whose goods were not received, cancelling is refused too: the goods are there, so they are received and the order is closed instead.

These are additive API changes (one route, one notification type, two shipment fields); no existing request changes meaning, except that cancelling an order with a delivered shipment now answers 409.

## D2. L4/audit-3 L6: the parking backfill is an operator step

`backend/scripts/migrations/backfillAnomalyCheckParking.js` is a one-off script, like the earlier backfills: dry run by default, `--apply` to write, idempotent. It is not run automatically at start-up, because a deployment must not rewrite data on boot. After deploying, an operator runs it once (back up first). Until then, an anomaly check dead-lettered before G6 keeps parking its position, as before.

## D3. L4/audit-3 L1: creators do not cancel their own drafts

The requisition Cancel button now requires `requisitions:reject`, the permission the endpoint requires. Roles that can only create requisitions still cannot cancel drafts, their own included. Cancelling a document is a review action, the same rule as rejecting. A draft that is never submitted has no effect on stock on order. A reviewer (owner or manager) can cancel it if it blocks a delete. Letting requesters cancel their own drafts would add a second permission rule to the endpoint, which is new behaviour this close-out does not add.

## D4. L4/G18: dead code kept where tests call it

`inventoryRepository.findBalances` had no caller anywhere and was removed. Existing tests call the cursor-pagination helpers, `idempotencyStore.ensureIndexes` and `notificationService.createAndDispatch` (`docs/evidence/sde2-closeout/L4-G18-references.txt`). Removing them would mean deleting those tests, which the hard rules forbid, so they stay. G18 is Partial.

## D5. L4/G9: a midnight end date means the whole day

An analytics `endDate` that falls exactly on midnight UTC, which is what a date-only value from the date picker becomes, is extended to the last millisecond of that day. A full timestamp at exactly midnight UTC is extended too. That is the accepted edge of the rule, since the API takes dates, not instants.

## D6. L4/G17: the tracking version is optional

`POST /shipments/:id/track` accepts an optional `version`. When sent, a mismatch answers `409 CONFLICT`. Making it required would break every existing client, so this is additive: the web app sends it, and older clients behave as before.

## D7. L4/G10: first movements write their product and warehouse

When a movement creates a stock position (the balance upsert's revision is 1), it bumps a `movementGuard` counter on the product and the warehouse. A concurrent delete of either then write-conflicts with it. The retry sees the record gone and answers 404, so the stock is never written. Later movements of the position do not pay this extra write, so the J2 hot path is unchanged.

## D8. L4/audit-3 L3 and L4: forecast accuracy changes its numbers

Accuracy now scores every open window, including those with no sales yet, against its pro-rated share. It scores over the period the forecast covers: from its first point's date for `horizonDays`, falling back to `[requested, targetEndDate]` for older logs. The forecast accuracy KPI will read lower for organisations whose recent forecasts have not sold yet. That is the bias L4 reported, now removed.

## D9. L6/R1: a shipment of a received order is not cancelled

Once a purchase order is fully received while its shipment is still tracked, the receipt leaves the supplier's delivery count to that shipment (audit A5). Cancelling the shipment would lose that count, so the cancel is refused with `409 INVALID_STATE` and the message says to mark the shipment delivered instead. The cancel writes the same order guard a new shipment writes (K1), so a receipt committing at the same time write-conflicts with it and one of them sees the other. Counting the delivery inside the cancel was the alternative; it was rejected because a cancelled shipment must never count as a delivery (L2).

## D10. L6/R3: resolving an alert sends no note

The web app sent `notes: "Resolved by manager"` with every resolve, whatever the user's role. Notes are optional and the audit row already records who resolved the alert and their role, so the request now sends none. Acknowledge keeps its existing note: it was not part of this run and changing it is not needed to fix R3.

## D11. L6/F2: a finished order's stray shipment may be cancelled

The review of the L6 fixes found that the R1 check also refused a shipment whose order is CLOSED or CANCELLED. Since K4 and G2 such an order cannot have a shipment on its way, so only older data is affected. Neither status takes a receipt, so cancelling cannot lose a counted delivery, while delivering would add one to a finished order. The cancel is therefore refused only when the order is RECEIVED. The brief allows no further review, so this fix is covered by its tests and the gates, not by a third review.
