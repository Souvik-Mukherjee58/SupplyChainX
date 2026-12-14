// Purpose: Carrier abstraction so tracking logic is independent of the (simulated) carrier implementation.
// @ts-check
import crypto from 'node:crypto';

/** @typedef {import('../../types/common.js').IdLike} IdLike */

/**
 * @typedef {object} CarrierCreateTrackingParams
 * @property {IdLike} orgId
 * @property {string} poNumber
 * @property {string} origin
 * @property {string} destination
 * @property {Date | string} expectedDeliveryDate
 * @property {number} [simulatedDelayHours]
 */

/**
 * @typedef {object} CarrierShipmentState
 * @property {string} status
 * @property {string} carrierCode
 * @property {Date | string} eta
 * @property {Date | string} expectedDeliveryDate
 * @property {string} [destination]
 * @property {string} [delayReason]
 */

/**
 * @typedef {object} CarrierTrackingUpdateOptions
 * @property {'advance' | 'delay' | 'deliver'} [action]
 * @property {number} [delayHours]
 * @property {string | undefined} [location]
 * @property {string | undefined} [message]
 */

/** @type {readonly ['SIM-EXPRESS', 'SIM-FREIGHT', 'SIM-COASTAL', 'SIM-BACKUP-AIR']} */
export const CARRIER_CODES = ['SIM-EXPRESS', 'SIM-FREIGHT', 'SIM-COASTAL', 'SIM-BACKUP-AIR'];

const ADVANCE_FLOW = ['LABEL_CREATED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED'];

class CarrierAdapterInterface {
  /** @param {CarrierCreateTrackingParams} _params */
  createTracking(_params) {
    throw new Error('Not implemented');
  }

  /**
   * @param {CarrierShipmentState} _shipment
   * @param {CarrierTrackingUpdateOptions} [_options]
   */
  fetchTrackingUpdate(_shipment, _options) {
    throw new Error('Not implemented');
  }
}

/**
 * @param {{
 *   shipment: CarrierShipmentState,
 *   expectedMs: number,
 *   delayHours: number,
 *   location: string,
 *   message: string
 * }} params
 */
function buildDelayTransition({ shipment, expectedMs, delayHours, location, message }) {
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
function buildDeliverTransition(shipment, now, location, message) {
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
function buildAdvanceTransition(shipment, location, message) {
  let nextStatus = shipment.status;
  if (shipment.status === 'DELAYED') {
    nextStatus = 'IN_TRANSIT';
  } else {
    const idx = ADVANCE_FLOW.indexOf(shipment.status);
    const candidate = idx >= 0 && idx < ADVANCE_FLOW.length - 1 ? ADVANCE_FLOW[idx + 1] : undefined;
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

export class SimulatedCarrierAdapter extends CarrierAdapterInterface {
  /** @param {string} [carrierCode] */
  constructor(carrierCode = 'SIM-EXPRESS') {
    super();
    this.carrierCode = carrierCode;
  }

  /** @override @param {CarrierCreateTrackingParams} params */
  createTracking({
    orgId,
    poNumber,
    origin,
    destination,
    expectedDeliveryDate,
    simulatedDelayHours = 0,
  }) {
    const suffix = crypto
      .createHash('sha256')
      .update(`${orgId}:${poNumber}:${Date.now()}:${crypto.randomBytes(8).toString('hex')}`)
      .digest('hex')
      .slice(0, 10)
      .toUpperCase();

    const prefix = this.carrierCode.replace('SIM-', '');
    const trackingNumber = `SIM-${prefix}-${suffix}`;
    const expectedMs = new Date(expectedDeliveryDate).getTime();
    const eta = new Date(expectedMs + simulatedDelayHours * 3600 * 1000);
    const delayed = simulatedDelayHours > 0 || eta.getTime() > expectedMs;
    const status = delayed ? 'DELAYED' : 'LABEL_CREATED';
    const message = delayed
      ? `Simulated ${this.carrierCode} hub congestion (+${simulatedDelayHours}h delay)`
      : `Simulated ${this.carrierCode} shipping label generated (${origin} -> ${destination})`;

    return {
      simulated: true,
      carrierCode: this.carrierCode,
      trackingNumber,
      status,
      eta,
      delayed,
      delayReason: delayed ? message : '',
      checkpoint: {
        status,
        location: origin || 'Origin Dispatch',
        message,
        timestamp: new Date(),
        source: `simulated:${this.carrierCode}`,
      },
    };
  }

  /**
   * @override
   * @param {CarrierShipmentState} shipment
   * @param {CarrierTrackingUpdateOptions} [options]
   */
  fetchTrackingUpdate(
    shipment,
    { action = 'advance', delayHours = 48, location = '', message = '' } = {}
  ) {
    const expectedMs = new Date(shipment.expectedDeliveryDate).getTime();
    const now = new Date();
    let t;
    if (action === 'delay') {
      t = buildDelayTransition({ shipment, expectedMs, delayHours, location, message });
    } else if (action === 'deliver') {
      t = buildDeliverTransition(shipment, now, location, message);
    } else {
      t = buildAdvanceTransition(shipment, location, message);
    }

    const isStillLate = t.nextStatus !== 'DELIVERED' && t.nextEta.getTime() > expectedMs;
    const delayed = t.nextStatus === 'DELAYED' || isStillLate;

    return {
      simulated: true,
      status: t.nextStatus,
      eta: t.nextEta,
      delayed,
      delayReason: t.delayReason,
      deliveredAt: t.deliveredAt,
      checkpoint: {
        status: t.nextStatus,
        location: t.defaultLocation,
        message: t.defaultMsg,
        timestamp: now,
        source: `simulated:${shipment.carrierCode}`,
      },
    };
  }
}

export class PriorityAirCarrierAdapter extends CarrierAdapterInterface {
  constructor() {
    super();
    this.carrierCode = 'SIM-BACKUP-AIR';
  }

  /** @override @param {CarrierCreateTrackingParams} params */
  createTracking({ poNumber, origin, destination, expectedDeliveryDate, simulatedDelayHours = 0 }) {
    const token = crypto
      .createHash('md5')
      .update(`${poNumber}:${Date.now()}`)
      .digest('hex')
      .slice(0, 8)
      .toUpperCase();
    const expectedMs = new Date(expectedDeliveryDate).getTime();
    const eta = new Date(expectedMs - 12 * 3600 * 1000 + simulatedDelayHours * 3600 * 1000);
    const delayed = eta.getTime() > expectedMs;
    const status = delayed ? 'DELAYED' : 'LABEL_CREATED';

    return {
      simulated: true,
      carrierCode: this.carrierCode,
      trackingNumber: `AIR-${token}`,
      status,
      eta,
      delayed,
      delayReason: delayed ? `Priority Air slot delayed (+${simulatedDelayHours}h)` : '',
      checkpoint: {
        status,
        location: origin || 'Air Cargo Terminal',
        message: `Air waybill issued (${origin} -> ${destination})`,
        timestamp: new Date(),
        source: 'simulated:SIM-BACKUP-AIR',
      },
    };
  }

  /**
   * @override
   * @param {CarrierShipmentState} shipment
   * @param {CarrierTrackingUpdateOptions} [options]
   */
  fetchTrackingUpdate(shipment, options = {}) {
    return new SimulatedCarrierAdapter(this.carrierCode).fetchTrackingUpdate(shipment, {
      delayHours: 24,
      ...options,
    });
  }
}

/** @param {string} carrierCode */
export function createCarrierAdapter(carrierCode) {
  if (!CARRIER_CODES.some((c) => c === carrierCode)) {
    throw new Error(`Unsupported simulated carrier: ${carrierCode}`);
  }
  return carrierCode === 'SIM-BACKUP-AIR'
    ? new PriorityAirCarrierAdapter()
    : new SimulatedCarrierAdapter(carrierCode);
}
