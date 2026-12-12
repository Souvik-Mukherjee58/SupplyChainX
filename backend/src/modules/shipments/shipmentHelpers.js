// @ts-check
import { AppError } from '../../utils/envelope.js';
import { Supplier } from '../suppliers/model.js';
import { PredictionLog } from '../anomalies/model.js';
import { notificationRepository } from '../notifications/repository.js';
import { procurementRepository } from '../procurement/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { supplierRepository } from '../suppliers/repository.js';

function formatWarehouseDestination(warehouse) {
  const loc = /** @type {any} */ (warehouse?.location);
  if (loc?.city) {
    return `${loc.city}, ${loc.country || 'IN'}`;
  }
  return warehouse?.name || 'Destination Warehouse';
}

export async function resolveShipmentContext({ purchaseOrderId, orgId, data, session }) {
  const po = await procurementRepository.findPurchaseOrderByIdAndOrg(
    purchaseOrderId,
    orgId,
    session
  );
  if (!po) {
    throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
  }
  if (po.status === 'CLOSED') {
    throw new AppError(409, 'INVALID_STATE', 'Cannot create shipment for a CLOSED purchase order');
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

export async function notifyCreateDelayIfNeeded({ orgId, shipment, po, session }) {
  if (!shipment.delayed) return null;
  return notificationRepository.create(
    {
      orgId,
      type: 'shipment_delayed',
      severity: 'warning',
      title: `Shipment delayed: ${shipment.shipmentNumber}`,
      message: `${shipment.trackingNumber} (${shipment.carrierCode}) ETA exceeds expected PO delivery date for PO ${po.poNumber}.`,
      recipientRoles: ['owner', 'supply_chain_manager', 'procurement_manager', 'warehouse_manager'],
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

export async function recordDeliveredMetrics({ orgId, current, trackUpdate, session }) {
  if (trackUpdate.status !== 'DELIVERED' || current.supplierMetricsRecorded) {
    return false;
  }
  const deliveredOnTime =
    trackUpdate.deliveredAt.getTime() <= new Date(current.expectedDeliveryDate).getTime() &&
    !current.delayed;
  await Supplier.updateOne(
    { _id: current.supplierId, orgId },
    { $inc: { totalDeliveries: 1, onTimeDeliveries: deliveredOnTime ? 1 : 0 } },
    { session }
  );
  await PredictionLog.updateMany(
    {
      orgId,
      modelName: 'delivery_delay',
      entityType: 'shipment',
      entityId: current._id.toString(),
    },
    { $set: { actualOutcome: { delayed: !deliveredOnTime }, evaluatedAt: new Date() } },
    { session }
  );
  return true;
}

export async function notifyTrackDelayIfTriggered({ orgId, current, nextDoc, session }) {
  if (current.delayed || !nextDoc.delayed) return null;
  return notificationRepository.create(
    {
      orgId,
      type: 'shipment_delayed',
      severity: 'warning',
      title: `Shipment delayed: ${nextDoc.shipmentNumber}`,
      message: `${nextDoc.trackingNumber} flagged delayed: ${nextDoc.delayReason || 'ETA shifted past expected date'}.`,
      recipientRoles: ['owner', 'supply_chain_manager', 'procurement_manager', 'warehouse_manager'],
      entityType: 'shipment',
      entityId: nextDoc._id.toString(),
      metadata: { shipmentNumber: nextDoc.shipmentNumber, eta: nextDoc.eta },
    },
    session
  );
}
