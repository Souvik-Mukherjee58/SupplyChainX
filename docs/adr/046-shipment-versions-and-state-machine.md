# ADR-046: Shipment Edits Require a Version and Follow a State Machine

## Status

Accepted (overnight 3, item H3; audit A13).

## Context

`PATCH /api/v1/shipments/:id` took an optional `version`. Without one, the update matched any version, so the last write won. It also checked no status: a delivered shipment's expected delivery date could still be changed after its on-time outcome and delay-prediction accuracy had been recorded against that date ([before](../evidence/sde3-9b/H3-before.txt)).

Tracking updates refused only delivered and cancelled shipments. Any other status change the carrier adapter produced was saved.

## Decision

- **Version required.** `version` is required on shipment PATCH, as it is on requisitions and purchase orders. The update matches `{ _id, orgId, version }`, so a mismatch, including a concurrent edit from the same version, is `409 CONFLICT`. A missing version is `400 VALIDATION_ERROR` naming the field.
- **Edits by status** (`shipmentStateMachine.js`, pure, mutation-tested). Each status lists the details a PATCH may still change:

  | Status               | Editable                                              |
  | -------------------- | ----------------------------------------------------- |
  | LABEL_CREATED        | origin, destination, distanceKm, expectedDeliveryDate |
  | IN_TRANSIT, DELAYED  | destination, distanceKm, expectedDeliveryDate         |
  | OUT_FOR_DELIVERY     | expectedDeliveryDate                                  |
  | DELIVERED, CANCELLED | nothing                                               |

  Any other field in the edit is `409 INVALID_STATE` with `details: { status, fields }`. That is the code the API already uses for an action the current state forbids, such as closing a purchase order that is not received.

- **Transitions.** Before a tracking update is saved, its status change must be in the transition table. Otherwise it is `409 INVALID_TRANSITION`, the code already used for requisitions and purchase orders:

  | From             | To                                                          |
  | ---------------- | ----------------------------------------------------------- |
  | LABEL_CREATED    | IN_TRANSIT, DELAYED, DELIVERED, CANCELLED                   |
  | IN_TRANSIT       | OUT_FOR_DELIVERY, DELAYED, DELIVERED, CANCELLED             |
  | DELAYED          | IN_TRANSIT, DELAYED, OUT_FOR_DELIVERY, DELIVERED, CANCELLED |
  | OUT_FOR_DELIVERY | DELIVERED, DELAYED                                          |

  A carrier may report a delivery from any open status (missed scans), and a delay may be extended. Nothing leaves DELIVERED or CANCELLED, and nothing goes back to LABEL_CREATED or from the last leg back into transit.

## Migration

No first-party client PATCHes shipments without a version: the frontend does not edit shipments, and the e2e and fuzz suites do not call this route. External clients must read the shipment and send its `version`; without one they get a 400 that names the field. No compatibility window was added (decision E10).

## Alternatives considered

- **Accept a missing version for a deprecation period:** keeps last-write-wins open, for clients that do not exist in this codebase.
- **`If-Match` / ETag headers:** the rest of the API carries `version` in the body; one resource with a different convention would be a surprise.
- **Forbid delivery straight from LABEL_CREATED:** the simulated carriers allow it, and existing flows (and the frontend's Deliver button) rely on it.

## Proof

- `backend/tests/integration/shipment-updates.test.js`: a missing version is a 400; concurrent edits from the same version give one 200 and one 409; a stale version is a 409; each status's allowed and forbidden edits; no edits after delivery; no tracking after delivery.
- `backend/tests/unit/shipment-state-machine.test.js`: every allowed and a set of forbidden transitions, and the editable fields per status. The module is in the Stryker mutate list, at a 100% score.

## Amendment (overnight-5 L2): cancelling a shipment through the API

The state machine already allowed LABEL_CREATED, IN_TRANSIT and DELAYED to move to CANCELLED, but no API path did it. `POST /shipments/:id/cancel` (`shipments:update`, `{ version, reason? }`) now does, in a transaction: version check, `CANCELLED` status with `cancelledAt` and `cancelReason`, a status-history entry, an audit row and a notification (`backend/src/modules/shipments/cancelShipment.js`). OUT_FOR_DELIVERY is not cancellable. A cancelled shipment never counts in supplier delivery stats, frees its order for another shipment, a cancel or a close, and is ignored by the receipt's "counted per shipment" check. Decision D1 in `docs/overnight-5/decisions.md`; tests `backend/tests/integration/closeout/l2-shipment-cancel.test.js` and `frontend/tests/ShipmentCancel.test.jsx`.
