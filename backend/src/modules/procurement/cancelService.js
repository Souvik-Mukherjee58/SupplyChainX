// Purpose: Cancel procurement work that will never complete (audit-2 G2): an OPEN purchase order with no receipts, or a DRAFT or APPROVED requisition. A cancelled document stops counting as stock on order and stops blocking deletes of what it references.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { auditService } from '../audit/service.js';
import { canTransitionPo, canTransitionRequisition } from './schema.js';
import { procurementRepository } from './repository.js';
import { shipmentRepository } from '../shipments/repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * @typedef {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   id: string,
 *   version: number,
 *   requestId?: string | null | undefined
 * }} CancelParams
 */

/**
 * @typedef {{
 *   label: string,
 *   action: string,
 *   resource: string,
 *   canCancel: (status: string) => boolean,
 *   load: (id: string, orgId: IdLike, session: import('../../types/common.js').MongoSession) => Promise<any>,
 *   update: (params: any, session: import('../../types/common.js').MongoSession) => Promise<any>,
 *   number: (doc: any) => string,
 *   blocker: (doc: any, orgId: IdLike, session: import('../../types/common.js').MongoSession) => Promise<string | null>
 * }} CancelTarget
 */

/** @type {CancelTarget} */
const PURCHASE_ORDER = {
  label: 'Purchase order',
  action: 'purchase_order.cancel',
  resource: 'purchase_orders',
  canCancel: (status) => canTransitionPo(status, 'CANCELLED'),
  // M2, P2, K5: an order is not cancelled while a shipment is on its way (cancel the shipment
  // first) or after one was delivered (its goods are there: receive them, then close the order).
  blocker: async (doc, orgId, session) => {
    const ref = { orgId, purchaseOrderId: doc._id };
    if (await shipmentRepository.existsForPurchaseOrder(ref, { active: true }, session)) {
      return 'Purchase order has a shipment on its way; cancel the shipment first';
    }
    if (await shipmentRepository.existsForPurchaseOrder(ref, { delivered: true }, session)) {
      return 'Purchase order has a delivered shipment; receive the goods and close the order instead';
    }
    return null;
  },
  load: (id, orgId, session) =>
    procurementRepository.findPurchaseOrderByIdAndOrg(id, orgId, session),
  update: (params, session) => procurementRepository.updatePurchaseOrderVersioned(params, session),
  number: (doc) => doc.poNumber,
};

/** @type {CancelTarget} */
const REQUISITION = {
  label: 'Requisition',
  action: 'requisition.cancel',
  resource: 'requisitions',
  canCancel: (status) => canTransitionRequisition(status, 'CANCELLED'),
  blocker: async () => null,
  load: (id, orgId, session) => procurementRepository.findRequisitionByIdAndOrg(id, orgId, session),
  update: (params, session) => procurementRepository.updateRequisitionVersioned(params, session),
  number: (doc) => doc.reqNumber,
};

/**
 * @param {CancelParams} params
 * @param {CancelTarget} target
 */
function cancelDocument({ orgId, actorUserId, actorRole, id, version, requestId }, target) {
  return withTransaction(async (session) => {
    const current = await target.load(id, orgId, session);
    if (!current) throw new AppError(404, 'NOT_FOUND', `${target.label} not found`);
    if (current.version !== version) {
      throw new AppError(409, 'CONFLICT', `${target.label} was modified concurrently`);
    }
    if (!target.canCancel(current.status)) {
      throw new AppError(
        409,
        'INVALID_TRANSITION',
        `Cannot cancel a ${String(current.status)} ${target.label.toLowerCase()}`
      );
    }
    const blocked = await target.blocker(current, orgId, session);
    if (blocked) throw new AppError(409, 'IN_USE', blocked);
    const updated = await target.update(
      {
        id,
        orgId,
        expectedVersion: version,
        expectedStatus: current.status,
        updates: { status: 'CANCELLED', cancelledBy: actorUserId, cancelledAt: new Date() },
      },
      session
    );
    if (!updated) throw new AppError(409, 'CONFLICT', `${target.label} was modified concurrently`);
    await auditService.recordFor(
      { orgId, actorUserId, actorRole, requestId },
      {
        action: target.action,
        resource: target.resource,
        resourceId: updated._id,
        details: { number: target.number(updated), from: current.status },
      },
      session
    );
    return updated;
  });
}

export const cancelService = {
  /** @param {CancelParams} params */
  cancelPurchaseOrder: (params) => cancelDocument(params, PURCHASE_ORDER),
  /** @param {CancelParams} params */
  cancelRequisition: (params) => cancelDocument(params, REQUISITION),
};
