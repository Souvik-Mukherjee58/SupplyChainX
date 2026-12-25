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
