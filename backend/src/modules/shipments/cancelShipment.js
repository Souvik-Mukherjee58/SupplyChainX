// Purpose: Cancel a shipment that has not reached its last leg (overnight-5 L2, audit-4 K3): LABEL_CREATED, IN_TRANSIT or DELAYED. A cancelled shipment is final, never counts as a delivery (on time or late), and frees its purchase order for another shipment, a cancel or a close. Version-checked, audited and announced like a tracking update.
// @ts-check
import { SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';
import { AppError } from '../../utils/envelope.js';
import { auditService } from '../audit/service.js';
import { notificationRepository } from '../notifications/repository.js';
import { procurementRepository } from '../procurement/repository.js';
import { shipmentGuardRepository } from '../procurement/shipmentGuard.repository.js';
import { shipmentRepository } from './repository.js';
import { canTransitionShipment } from './shipmentStateMachine.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * R1: once the order is fully received, the receipt has left the delivery to this shipment (A5),
 * so it must stay deliverable. Claiming the order's guard also makes a concurrent receipt a write
 * conflict. F2: an order already CLOSED or CANCELLED with a shipment still on its way (data from
 * before the K4 and G2 guards) takes no receipt, so its shipment may be cancelled: it must not
 * add a delivery to a finished order.
 * @param {IdLike} purchaseOrderId
 * @param {IdLike} orgId
 * @param {MongoSession} session
 */
async function assertOrderAllowsCancel(purchaseOrderId, orgId, session) {
  if (await shipmentGuardRepository.claimForShipment({ id: purchaseOrderId, orgId }, session)) {
    return;
  }
  const po = await procurementRepository.findPurchaseOrderByIdAndOrg(
    purchaseOrderId,
    orgId,
    session
  );
  if (po?.status === 'RECEIVED') {
    throw new AppError(
      409,
      'INVALID_STATE',
      'Its purchase order is fully received: the goods have arrived, so mark the shipment delivered instead'
    );
  }
}

/**
 * The shipment, if it may be cancelled now: it exists, has not reached its last leg, is the
 * version the user saw, and its order does not forbid it (R1, F2).
 * @param {{ orgId: IdLike, id: string, version: number }} params
 * @param {MongoSession} session
 */
async function loadCancellable({ orgId, id, version }, session) {
  const current = await shipmentRepository.findByIdAndOrg(id, orgId, session);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
  if (!canTransitionShipment(current.status, 'CANCELLED')) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `A ${current.status} shipment cannot be cancelled`
    );
  }
  if (current.version !== version) {
    throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');
  }
  await assertOrderAllowsCancel(current.purchaseOrderId, orgId, session);
  return current;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   id: string,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   data: { version: number, reason?: string | undefined },
 *   requestId?: string | null | undefined
 * }} params
 * @param {MongoSession} session
 */
export async function cancelShipmentInSession(
  { orgId, id, actorUserId, actorRole, data, requestId },
  session
) {
  const current = await loadCancellable({ orgId, id, version: data.version }, session);
  const reason = data.reason || 'Shipment cancelled';
  const cancelled = await shipmentRepository.pushTrackingUpdate(
    {
      id,
      orgId,
      version: current.version,
      updates: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
      checkpoint: {
        status: 'CANCELLED',
        location: '',
        message: reason,
        timestamp: new Date(),
        source: 'user',
      },
    },
    session
  );
  if (!cancelled) throw new AppError(409, 'CONFLICT', 'Shipment was modified concurrently');
  await auditService.recordFor(
    { orgId, actorUserId, actorRole, requestId },
    {
      action: 'shipment.cancel',
      resource: 'shipments',
      resourceId: cancelled._id,
      details: { shipmentNumber: cancelled.shipmentNumber, from: current.status, reason },
    },
    session
  );
  const notification = await notificationRepository.create(
    {
      orgId,
      type: 'shipment_cancelled',
      severity: 'info',
      title: `Shipment cancelled: ${cancelled.shipmentNumber}`,
      message: `${cancelled.trackingNumber} (${cancelled.carrierCode}) was cancelled: ${reason}.`,
      recipientRoles: [...SHIPMENT_ALERT_ROLES],
      entityType: 'shipment',
      entityId: cancelled._id.toString(),
      metadata: { shipmentNumber: cancelled.shipmentNumber, from: current.status },
    },
    session
  );
  return { cancelled, notification };
}
