// Purpose: Shipment create and tracking-sync writes that must commit atomically with audit and outbox rows.
// @ts-check
import crypto from 'node:crypto';
import { AppError } from '../../utils/envelope.js';
import { auditService } from '../audit/service.js';
import { createCarrierAdapter } from './carrierAdapter.js';
import { canTransitionShipment } from './shipmentStateMachine.js';
import { shipmentRepository } from './repository.js';
import { shipmentGuardRepository } from '../procurement/shipmentGuard.repository.js';
import {
  notifyCreateDelayIfNeeded,
  notifyTrackDelayIfTriggered,
  recordDeliveredMetrics,
  resolveShipmentContext,
} from './shipmentHelpers.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateShipmentInput} CreateShipmentInput */
/** @typedef {import('../../types/requests.js').TrackShipmentInput} TrackShipmentInput */

function genShipmentNumber() {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SHP-${ts}-${rnd}`;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   data: CreateShipmentInput,
 *   po: { _id: import('mongoose').Types.ObjectId, poNumber: string, supplierId: import('mongoose').Types.ObjectId, warehouseId: import('mongoose').Types.ObjectId, expectedDeliveryDate: Date },
 *   origin: string,
 *   destination: string,
 *   tracking: { carrierCode: string, trackingNumber: string, eta: Date, status: string, delayed: boolean, delayReason: string | null, checkpoint: Record<string, unknown> },
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
async function persistCreatedShipment({
  orgId,
  actorUserId,
  actorRole,
  data,
  po,
  origin,
  destination,
  tracking,
  requestId,
  session,
}) {
  const shipment = await shipmentRepository.create(
    {
      orgId,
      shipmentNumber: genShipmentNumber(),
      purchaseOrderId: po._id,
      supplierId: po.supplierId,
      warehouseId: po.warehouseId,
      carrierCode: tracking.carrierCode,
      trackingNumber: tracking.trackingNumber,
      origin,
      destination,
      distanceKm: data.distanceKm,
      expectedDeliveryDate: po.expectedDeliveryDate,
      eta: tracking.eta,
      status: tracking.status,
      delayed: tracking.delayed,
      delayReason: tracking.delayReason,
      statusHistory: [tracking.checkpoint],
      version: 1,
    },
    session
  );

  await auditService.record(
    {
      orgId,
      actorUserId,
      actorRole,
      action: 'shipment.create',
      resource: 'shipments',
      resourceId: shipment._id,
      details: {
        shipmentNumber: shipment.shipmentNumber,
        purchaseOrderId: po._id.toString(),
        carrierCode: shipment.carrierCode,
        delayed: shipment.delayed,
      },
      requestId,
    },
    session
  );

  const notification = await notifyCreateDelayIfNeeded({ orgId, shipment, po, session });
  return { shipment, notification };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   data: CreateShipmentInput,
 *   requestId?: string | null | undefined
 * }} params
 * @param {MongoSession} session
 */
export async function createShipmentInSession(
  { orgId, actorUserId, actorRole, data, requestId },
  session
) {
  const { po, origin, destination } = await resolveShipmentContext({
    purchaseOrderId: data.purchaseOrderId,
    orgId,
    data,
    session,
  });
  // K1/K2: write the order too, conditionally on it still taking shipments.
  if (!(await shipmentGuardRepository.claimForShipment({ id: po._id, orgId }, session))) {
    throw new AppError(409, 'INVALID_STATE', 'The purchase order no longer takes shipments');
  }

  const tracking = createCarrierAdapter(data.carrierCode).createTracking({
    orgId,
    poNumber: po.poNumber,
    origin,
    destination,
    expectedDeliveryDate: po.expectedDeliveryDate,
    simulatedDelayHours: data.simulatedDelayHours,
  });

  return persistCreatedShipment({
    orgId,
    actorUserId,
    actorRole,
    data,
    po,
    origin,
    destination,
    tracking,
    requestId,
    session,
  });
}

/**
 * The carrier's next tracking update, refused when the shipment is final or the update would
 * move its status in a way the state machine does not allow (H3): 409 INVALID_TRANSITION.
 * @param {Parameters<ReturnType<typeof createCarrierAdapter>['fetchTrackingUpdate']>[0] & { status: string, carrierCode: string }} current
 * @param {TrackShipmentInput} data
 */
function nextTrackingUpdate(current, data) {
  if (current.status === 'DELIVERED' || current.status === 'CANCELLED') {
    throw new AppError(409, 'INVALID_TRANSITION', `Shipment is already ${current.status}`);
  }
  const trackUpdate = createCarrierAdapter(current.carrierCode).fetchTrackingUpdate(current, data);
  if (!canTransitionShipment(current.status, trackUpdate.status)) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `Shipment cannot move from ${current.status} to ${trackUpdate.status}`
    );
  }
  return trackUpdate;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   id: string,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   data: TrackShipmentInput,
 *   requestId?: string | null | undefined
 * }} params
 * @param {MongoSession} session
 */
export async function syncTrackingInSession(
  { orgId, id, actorUserId, actorRole, data, requestId },
  session
) {
  const current = await shipmentRepository.findByIdAndOrg(id, orgId, session);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
  if (data.version !== undefined && data.version !== current.version) {
    throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');
  }
  const trackUpdate = nextTrackingUpdate(current, data);
  const supplierMetricsRecorded = await recordDeliveredMetrics({
    orgId,
    current,
    trackUpdate,
    session,
  });
  const updates = {
    status: trackUpdate.status,
    eta: trackUpdate.eta,
    delayed: trackUpdate.delayed,
    delayReason: trackUpdate.delayReason,
    deliveredAt: trackUpdate.deliveredAt,
    ...(supplierMetricsRecorded ? { supplierMetricsRecorded: true } : {}),
  };

  const nextDoc = await shipmentRepository.pushTrackingUpdate(
    { id, orgId, version: current.version, updates, checkpoint: trackUpdate.checkpoint },
    session
  );
  if (!nextDoc) throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');

  await auditService.record(
    {
      orgId,
      actorUserId,
      actorRole,
      action: 'shipment.track_sync',
      resource: 'shipments',
      resourceId: nextDoc._id,
      details: {
        shipmentNumber: nextDoc.shipmentNumber,
        action: data.action,
        status: nextDoc.status,
        delayed: nextDoc.delayed,
      },
      requestId,
    },
    session
  );

  const notification = await notifyTrackDelayIfTriggered({ orgId, current, nextDoc, session });
  return { nextDoc, notification };
}
