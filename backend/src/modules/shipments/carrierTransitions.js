// Purpose: Pure shipment status transitions (advance, delay, deliver) shared by every simulated carrier adapter.
// @ts-check
/** @typedef {import('./carrierAdapter.js').CarrierShipmentState} CarrierShipmentState */

const ADVANCE_FLOW = ['LABEL_CREATED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'];

/**
 * @param {{
 *   shipment: CarrierShipmentState,
 *   expectedMs: number,
 *   delayHours: number,
 *   location: string,
 *   message: string
 * }} params
 */
export function buildDelayTransition({ shipment, expectedMs, delayHours, location, message }) {
  const baseMs = Math.max(expectedMs, new Date(shipment.eta).getTime());
  const nextEta = new Date(baseMs + delayHours * 3600 * 1000);
  const delayReason = message || `Carrier transit delay (+${delayHours}h beyond promised ETA)`;
  return {
    nextStatus: 'DELAYED',
    nextEta,
    delayReason,
    defaultLocation: location || 'Customs / Sorting Hub',
    defaultMsg: delayReason,
    deliveredAt: null,
  };
}

/**
 * @param {CarrierShipmentState} shipment
 * @param {Date} now
 * @param {string} location
 * @param {string} message
 */
export function buildDeliverTransition(shipment, now, location, message) {
  const dest = location || shipment.destination || 'Receiving Dock';
  return {
    nextStatus: 'DELIVERED',
    nextEta: now,
    delayReason: shipment.delayReason || '',
    defaultLocation: dest,
    defaultMsg: message || `Delivered at ${dest}`,
    deliveredAt: now,
  };
}

/**
 * @param {CarrierShipmentState} shipment
 * @param {string} location
 * @param {string} message
 */
export function buildAdvanceTransition(shipment, location, message) {
  let nextStatus = shipment.status;
  if (shipment.status === 'DELAYED') {
    nextStatus = 'IN_TRANSIT';
  } else {
    const idx = ADVANCE_FLOW.indexOf(shipment.status);
    // Past the last step ADVANCE_FLOW[idx + 1] is undefined, so DELIVERED stays DELIVERED.
    const candidate = idx >= 0 ? ADVANCE_FLOW[idx + 1] : undefined;
    if (candidate) nextStatus = candidate;
  }
  return {
    nextStatus,
    nextEta: new Date(shipment.eta),
    delayReason: shipment.delayReason || '',
    defaultLocation: location || 'Linehaul Transit Center',
    defaultMsg: message || `Simulated status transitioned to ${nextStatus}`,
    deliveredAt: null,
  };
}
