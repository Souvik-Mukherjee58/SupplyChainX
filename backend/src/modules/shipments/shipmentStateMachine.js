// Purpose: Shipment state machine (H3): which status changes a tracking update may make, and which details each status still allows to be edited. Pure, for testing.
// @ts-check

/**
 * Status -> statuses a tracking update may move it to. A carrier may report a delivery from any
 * open status (missed scans), and a delay may be extended. Delivered and cancelled are final:
 * they have no entry, so nothing moves out of them.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const SHIPMENT_TRANSITIONS = Object.freeze({
  LABEL_CREATED: ['IN_TRANSIT', 'DELAYED', 'DELIVERED', 'CANCELLED'],
  IN_TRANSIT: ['OUT_FOR_DELIVERY', 'DELAYED', 'DELIVERED', 'CANCELLED'],
  DELAYED: ['IN_TRANSIT', 'DELAYED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'DELAYED'],
});

/**
 * Status -> details a PATCH may still change. The origin is fixed once the goods have left; on
 * the last leg only the expected date can move; nothing changes after delivery or cancellation,
 * because outcomes (on-time rate, delay-prediction accuracy) have been recorded against them.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const EDITABLE_FIELDS = Object.freeze({
  LABEL_CREATED: ['origin', 'destination', 'distanceKm', 'expectedDeliveryDate'],
  IN_TRANSIT: ['destination', 'distanceKm', 'expectedDeliveryDate'],
  DELAYED: ['destination', 'distanceKm', 'expectedDeliveryDate'],
  OUT_FOR_DELIVERY: ['expectedDeliveryDate'],
  DELIVERED: [],
  CANCELLED: [],
});

/**
 * @param {string} from
 * @param {string} to
 */
export function canTransitionShipment(from, to) {
  return SHIPMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

/** @param {string} status */
export function editableFields(status) {
  return [...(EDITABLE_FIELDS[status] ?? [])];
}

/**
 * The fields of an edit that the status does not allow (empty when the edit is allowed).
 * @param {string} status
 * @param {string[]} fields
 */
export function forbiddenEdits(status, fields) {
  const allowed = editableFields(status);
  return fields.filter((f) => !allowed.includes(f));
}
