// Purpose: Shipment side effects (delay notifications, delivery metrics) kept out of the transactional core.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { anomalyRepository } from '../anomalies/repository.js';
import { notificationRepository } from '../notifications/repository.js';
import { procurementRepository } from '../procurement/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

/**
 * @param {{ name?: string | undefined, location?: { city?: string | undefined, country?: string | undefined } | null | undefined } | null} warehouse
 * @returns {string}
 */
function formatWarehouseDestination(warehouse) {
  const loc = warehouse?.location;
  if (loc?.city) {
    return `${loc.city}, ${loc.country || 'IN'}`;
  }
  return warehouse?.name || 'Destination Warehouse';
}

/**
 * @param {{
 *   purchaseOrderId: string,
 *   orgId: IdLike,
 *   data: { origin?: string | undefined },
 *   session: MongoSession
 * }} params
 */
export async function resolveShipmentContext({ purchaseOrderId, orgId, data, session }) {
  const po = await procurementRepository.findPurchaseOrderByIdAndOrg(
    purchaseOrderId,
    orgId,
    session
  );
  if (!po) {
    throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
  }
  // M1: nor for a CANCELLED one, which will never be delivered.
  if (po.status === 'CLOSED' || po.status === 'RECEIVED' || po.status === 'CANCELLED') {
    // F9: a received PO's delivery is already counted; a shipment would count it again.
    throw new AppError(
      409,
      'INVALID_STATE',
      `Cannot create shipment for a ${po.status} purchase order`
    );
  }

  const warehouse = await warehouseRepository.findByIdAndOrg(
    po.warehouseId.toString(),
    orgId,
    session
  );
  const supplier = await supplierRepository.findByIdAndOrg(
    po.supplierId.toString(),
    orgId,
    session
  );

  const originFallback = supplier?.name ? `${supplier.name} Dispatch Hub` : 'Supplier Dispatch Hub';
  return {
    po,
    origin: data.origin || originFallback,
    destination: formatWarehouseDestination(warehouse),
  };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   shipment: { _id: import('mongoose').Types.ObjectId, shipmentNumber: string, trackingNumber: string, carrierCode: string, delayed?: boolean | undefined },
 *   po: { _id: import('mongoose').Types.ObjectId, poNumber: string },
 *   session: MongoSession
 * }} params
 */
export async function notifyCreateDelayIfNeeded({ orgId, shipment, po, session }) {
  if (!shipment.delayed) return null;
  return notificationRepository.create(
    {
      orgId,
      type: 'shipment_delayed',
      severity: 'warning',
      title: `Shipment delayed: ${shipment.shipmentNumber}`,
      message: `${shipment.trackingNumber} (${shipment.carrierCode}) ETA exceeds expected PO delivery date for PO ${po.poNumber}.`,
      recipientRoles: [...SHIPMENT_ALERT_ROLES],
      entityType: 'shipment',
      entityId: shipment._id.toString(),
      metadata: {
        shipmentNumber: shipment.shipmentNumber,
        trackingNumber: shipment.trackingNumber,
        affectedPos: [{ purchaseOrderId: po._id.toString(), poNumber: po.poNumber }],
      },
    },
    session
  );
}

/**
 * @param {{
 *   orgId: IdLike,
 *   current: { _id: import('mongoose').Types.ObjectId, supplierId: import('mongoose').Types.ObjectId, purchaseOrderId: import('mongoose').Types.ObjectId, supplierMetricsRecorded?: boolean | undefined, expectedDeliveryDate: Date | string, delayed?: boolean | undefined },
 *   trackUpdate: { status: string, deliveredAt: Date | null },
 *   session: MongoSession
 * }} params
 */
export async function recordDeliveredMetrics({ orgId, current, trackUpdate, session }) {
  if (
    trackUpdate.status !== 'DELIVERED' ||
    current.supplierMetricsRecorded ||
    !trackUpdate.deliveredAt
  ) {
    return false;
  }
  // F22: on time is the delivery date against the expected date at delivery. A delay flagged in
  // transit that was made up counts as on time for the supplier.
  const deliveredOnTime =
    trackUpdate.deliveredAt.getTime() <= new Date(current.expectedDeliveryDate).getTime();
  await supplierRepository.incrementDeliveryStats(
    { id: current.supplierId, orgId, onTime: deliveredOnTime },
    session
  );
  // F9: the PO's receipt must not count this delivery again, even if the shipment is deleted.
  await procurementRepository.markDeliveryCounted({ id: current.purchaseOrderId, orgId }, session);
  await anomalyRepository.markDelayPredictionOutcomes(
    // A delay prediction is scored on whether the shipment was delayed at all, in transit or late.
    {
      orgId,
      entityId: current._id.toString(),
      delayed: !deliveredOnTime || Boolean(current.delayed),
      evaluatedAt: new Date(),
    },
    session
  );
  return true;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   current: { delayed?: boolean | undefined },
 *   nextDoc: { _id: import('mongoose').Types.ObjectId, delayed?: boolean | undefined, shipmentNumber: string, trackingNumber?: string | undefined, delayReason?: string | undefined, eta?: Date | string | undefined },
 *   session: MongoSession
 * }} params
 */
export async function notifyTrackDelayIfTriggered({ orgId, current, nextDoc, session }) {
  if (current.delayed || !nextDoc.delayed) return null;
  return notificationRepository.create(
    {
      orgId,
      type: 'shipment_delayed',
      severity: 'warning',
      title: `Shipment delayed: ${nextDoc.shipmentNumber}`,
      message: `${nextDoc.trackingNumber} flagged delayed: ${nextDoc.delayReason || 'ETA shifted past expected date'}.`,
      recipientRoles: [...SHIPMENT_ALERT_ROLES],
      entityType: 'shipment',
      entityId: nextDoc._id.toString(),
      metadata: { shipmentNumber: nextDoc.shipmentNumber, eta: nextDoc.eta },
    },
    session
  );
}
