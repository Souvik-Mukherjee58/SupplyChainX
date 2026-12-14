// Purpose: Converts an approved requisition into a purchase order inside the caller's transaction.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from '../suppliers/repository.js';
import { canTransitionRequisition } from './schema.js';
import { procurementRepository } from './repository.js';
import { genProcurementCode } from './requisitionService.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */

/**
 * @param {{
 *   orgId: IdLike,
 *   id: string,
 *   version: number,
 *   supplierId: string,
 *   session: MongoSession
 * }} params
 */
async function validateAndLockRequisition({ orgId, id, version, supplierId, session }) {
  const current = await procurementRepository.findRequisitionByIdAndOrg(id, orgId, session);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
  if (current.version !== version) {
    throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
  }
  if (!canTransitionRequisition(current.status, 'CONVERTED_TO_PO')) {
    throw new AppError(
      409,
      'INVALID_TRANSITION',
      `Cannot convert requisition in status ${current.status} to PO`
    );
  }

  const supplier = await supplierRepository.findByIdAndOrg(supplierId, orgId, session);
  if (!supplier) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');

  const updatedReq = await procurementRepository.updateRequisitionVersioned(
    {
      id,
      orgId,
      expectedVersion: version,
      expectedStatus: current.status,
      updates: { status: 'CONVERTED_TO_PO', supplierId: supplier._id },
    },
    session
  );
  if (!updatedReq) throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
  return { current, supplier };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   id: string,
 *   version: number,
 *   supplierId: string,
 *   expectedDeliveryDate: Date,
 *   requestId?: string | null | undefined
 * }} params
 * @param {MongoSession} session
 */
export async function executeConvertToPoInTx(
  { orgId, actorUserId, actorRole, id, version, supplierId, expectedDeliveryDate, requestId },
  session
) {
  const { current, supplier } = await validateAndLockRequisition({
    orgId,
    id,
    version,
    supplierId,
    session,
  });

  const poItems = current.items.map((item) => ({
    productId: item.productId,
    sku: item.sku,
    name: item.name,
    orderedQty: item.quantity,
    receivedQty: 0,
    unitCostPaise: item.unitCostPaise,
    lineTotalPaise: item.lineTotalPaise,
  }));

  const po = await procurementRepository.createPurchaseOrder(
    {
      orgId,
      poNumber: genProcurementCode('PO'),
      requisitionId: current._id,
      supplierId: supplier._id,
      warehouseId: current.warehouseId,
      expectedDeliveryDate,
      items: poItems,
      totalAmountPaise: current.totalAmountPaise,
      status: 'OPEN',
      createdBy: actorUserId,
      version: 1,
    },
    session
  );

  await auditService.record(
    {
      orgId,
      actorUserId,
      actorRole,
      action: 'purchase_order.create',
      resource: 'purchase_orders',
      resourceId: po._id,
      details: { poNumber: po.poNumber, requisitionId: current._id.toString() },
      requestId,
    },
    session
  );

  return po;
}
