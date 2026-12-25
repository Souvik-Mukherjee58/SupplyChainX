// Purpose: Goods-receipt transaction: PO status, stock receipts and outbox events succeed or fail together.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { auditService } from '../audit/service.js';
import { shipmentRepository } from '../shipments/repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { canTransitionPo } from './schema.js';
import { procurementRepository } from './repository.js';
import { genProcurementCode } from './requisitionService.js';
import { applyReceiptLineItems } from './receiptHelper.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ReceiveGoodsInput} ReceiveGoodsInput */

/**
 * @param {{ version: number, status: string } | null} po
 * @param {number} expectedVersion
 */
function assertPoCanReceive(po, expectedVersion) {
  if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
  if (po.version !== expectedVersion) {
    throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');
  }
  const canPartial = canTransitionPo(po.status, 'PARTIALLY_RECEIVED');
  const canFull = canTransitionPo(po.status, 'RECEIVED');
  if (!canPartial && !canFull) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `Cannot receive goods for purchase order in status ${po.status}`
    );
  }
}

/**
 * @param {{
 *   orgId: IdLike,
 *   po: { _id: import('mongoose').Types.ObjectId, poNumber: string, warehouseId: import('mongoose').Types.ObjectId },
 *   updatedPo: Record<string, unknown>,
 *   nextStatus: string,
 *   receiptItems: unknown[],
 *   receiptNumber: string,
 *   receivedAt: Date,
 *   totalCostPaise: number,
 *   notes?: string | undefined,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
async function createGoodsReceiptRecord({
  orgId,
  po,
  updatedPo,
  nextStatus,
  receiptItems,
  receiptNumber,
  receivedAt,
  totalCostPaise,
  notes,
  actorUserId,
  actorRole,
  requestId,
  session,
}) {
  const receipt = await procurementRepository.createGoodsReceipt(
    {
      orgId,
      receiptNumber,
      purchaseOrderId: po._id,
      warehouseId: po.warehouseId,
      receivedBy: actorUserId,
      receivedAt,
      items: receiptItems,
      totalCostPaise,
      notes: notes || '',
    },
    session
  );

  await auditService.recordFor(
    { orgId, actorUserId, actorRole, requestId },
    {
      action: 'purchase_order.receive',
      resource: 'purchase_orders',
      resourceId: po._id,
      details: { poNumber: po.poNumber, receiptNumber, nextStatus, totalCostPaise },
    },
    session
  );

  return { purchaseOrder: updatedPo, receipt };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   po: {
 *     _id: import('mongoose').Types.ObjectId,
 *     poNumber: string,
 *     supplierId: import('mongoose').Types.ObjectId,
 *     warehouseId: import('mongoose').Types.ObjectId,
 *     expectedDeliveryDate: Date | string,
 *     status: string
 *   },
 *   expectedVersion: number,
 *   nextStatus: string,
 *   updatedItems: unknown[],
 *   receiptItems: unknown[],
 *   receiptNumber: string,
 *   receivedAt: Date,
 *   totalCostPaise: number,
 *   notes?: string | undefined,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   requestId?: string | null | undefined,
 *   session: MongoSession
 * }} params
 */
async function persistReceiptAndAudit({
  orgId,
  po,
  expectedVersion,
  nextStatus,
  updatedItems,
  receiptItems,
  receiptNumber,
  receivedAt,
  totalCostPaise,
  notes,
  actorUserId,
  actorRole,
  requestId,
  session,
}) {
  const updatedPo = await procurementRepository.updatePurchaseOrderVersioned(
    {
      id: po._id.toString(),
      orgId,
      expectedVersion,
      expectedStatus: po.status,
      updates: { items: updatedItems, status: nextStatus },
    },
    session
  );
  if (!updatedPo) throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');

  // A delivery counts once in the supplier's stats (audit A5): per shipment when the PO has
  // shipments (counted when each is delivered), otherwise here, when the PO is fully received.
  // F9: and never twice for one PO (a delivered shipment may have been deleted since).
  if (
    nextStatus === 'RECEIVED' &&
    !(await shipmentRepository.existsForPurchaseOrder(
      { orgId, purchaseOrderId: po._id },
      { excludeCancelled: true },
      session
    )) &&
    (await procurementRepository.markDeliveryCounted({ id: po._id, orgId }, session))
  ) {
    const onTime = receivedAt.getTime() <= new Date(po.expectedDeliveryDate).getTime();
    await supplierRepository.incrementDeliveryStats({ id: po.supplierId, orgId, onTime }, session);
  }

  return createGoodsReceiptRecord({
    orgId,
    po,
    updatedPo,
    nextStatus,
    receiptItems,
    receiptNumber,
    receivedAt,
    totalCostPaise,
    notes,
    actorUserId,
    actorRole,
    requestId,
    session,
  });
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   id: string,
 *   data: ReceiveGoodsInput,
 *   requestId?: string | null | undefined
 * }} params
 * @param {MongoSession} session
 */
export async function executeReceiveGoodsInTx(
  { orgId, actorUserId, actorRole, id, data, requestId },
  session
) {
  const po = await procurementRepository.findPurchaseOrderByIdAndOrg(id, orgId, session);
  assertPoCanReceive(po, data.version);
  if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');

  const receivedAt = data.receivedAt ? new Date(data.receivedAt) : new Date();
  const receiptNumber = genProcurementCode('GRN');
  const { updatedItems, receiptItems, totalCostPaise } = await applyReceiptLineItems({
    orgId,
    actorUserId,
    actorRole,
    po: { poNumber: po.poNumber, warehouseId: po.warehouseId, items: po.items },
    items: data.items,
    receiptNumber,
    notes: data.notes,
    requestId,
    session,
  });

  const allReceived = updatedItems.every((item) => item.receivedQty === item.orderedQty);
  const nextStatus = allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
  if (!canTransitionPo(po.status, nextStatus)) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `Cannot transition PO from ${po.status} to ${nextStatus}`
    );
  }

  return persistReceiptAndAudit({
    orgId,
    po,
    expectedVersion: data.version,
    nextStatus,
    updatedItems,
    receiptItems,
    receiptNumber,
    receivedAt,
    totalCostPaise,
    notes: data.notes,
    actorUserId,
    actorRole,
    requestId,
    session,
  });
}
