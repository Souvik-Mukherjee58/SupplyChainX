// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from '../suppliers/repository.js';
import { canTransitionPo, canTransitionRequisition } from './schema.js';
import { procurementRepository } from './repository.js';
import { genProcurementCode } from './requisitionService.js';
import { applyReceiptLineItems } from './receiptHelper.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ListPurchaseOrdersQuery} ListPurchaseOrdersQuery */
/** @typedef {import('../../types/requests.js').ReceiveGoodsInput} ReceiveGoodsInput */
/** @typedef {import('./receiptHelper.js').PoLineItem} PoLineItem */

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

export const purchaseOrderService = {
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
   */
  async convertToPo({
    orgId,
    actorUserId,
    actorRole,
    id,
    version,
    supplierId,
    expectedDeliveryDate,
    requestId,
  }) {
    return withTransaction(async (session) => {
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
      if (!updatedReq) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }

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
    });
  },

  /** @param {ListPurchaseOrdersQuery & { orgId: IdLike }} params */
  async listPurchaseOrders({ orgId, page, limit, status }) {
    const { items, total } = await procurementRepository.findPurchaseOrdersPaginated({
      orgId,
      page,
      limit,
      status,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {{ orgId: IdLike, id: string }} params */
  async getPurchaseOrder({ orgId, id }) {
    const po = await procurementRepository.findPurchaseOrderByIdPopulated(id, orgId);
    if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
    const receipts = await procurementRepository.findGoodsReceiptsByPo({
      orgId,
      purchaseOrderId: id,
    });
    return { ...po, receipts };
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: string,
   *   data: ReceiveGoodsInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async receiveGoods({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      const po = await procurementRepository.findPurchaseOrderByIdAndOrg(id, orgId, session);
      assertPoCanReceive(po, data.version);
      if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');

      const receivedAt = data.receivedAt ? new Date(data.receivedAt) : new Date();
      const receiptNumber = genProcurementCode('GRN');
      const { updatedItems, receiptItems, totalCostPaise } = await applyReceiptLineItems({
        orgId,
        actorUserId,
        actorRole,
        po: {
          poNumber: po.poNumber,
          warehouseId: po.warehouseId,
          items: po.items,
        },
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

      const updatedPo = await procurementRepository.updatePurchaseOrderVersioned(
        {
          id,
          orgId,
          expectedVersion: data.version,
          expectedStatus: po.status,
          updates: { items: updatedItems, status: nextStatus },
        },
        session
      );
      if (!updatedPo) {
        throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');
      }

      if (nextStatus === 'RECEIVED') {
        const onTime = receivedAt.getTime() <= new Date(po.expectedDeliveryDate).getTime();
        await supplierRepository.incrementDeliveryStats(
          { id: po.supplierId, orgId, onTime },
          session
        );
      }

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
          notes: data.notes || '',
        },
        session
      );

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'purchase_order.receive',
          resource: 'purchase_orders',
          resourceId: po._id,
          details: {
            poNumber: po.poNumber,
            receiptNumber,
            nextStatus,
            totalCostPaise,
          },
          requestId,
        },
        session
      );

      return { purchaseOrder: updatedPo, receipt };
    });
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: string,
   *   version: number,
   *   requestId?: string | null | undefined
   * }} params
   */
  async closePurchaseOrder({ orgId, actorUserId, actorRole, id, version, requestId }) {
    return withTransaction(async (session) => {
      const po = await procurementRepository.findPurchaseOrderByIdAndOrg(id, orgId, session);
      if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
      if (po.version !== version) {
        throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');
      }

      if (!canTransitionPo(po.status, 'CLOSED')) {
        throw new AppError(
          409,
          'INVALID_TRANSITION',
          `Cannot transition purchase order from ${po.status} to CLOSED`
        );
      }

      const updated = await procurementRepository.updatePurchaseOrderVersioned(
        {
          id,
          orgId,
          expectedVersion: version,
          expectedStatus: po.status,
          updates: { status: 'CLOSED', closedBy: actorUserId, closedAt: new Date() },
        },
        session
      );
      if (!updated) {
        throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');
      }

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'purchase_order.close',
          resource: 'purchase_orders',
          resourceId: po._id,
          details: { poNumber: po.poNumber, version: updated.version },
          requestId,
        },
        session
      );

      return updated;
    });
  },
};
