// Purpose: Purchase-order use cases (convert a requisition, list, get, receive, close) with state-machine checks and audit. Cancelling lives in cancelService.js.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { canTransitionPo } from './schema.js';
import { procurementRepository } from './repository.js';
import { shipmentRepository } from '../shipments/repository.js';
import { executeConvertToPoInTx } from './poHelpers.js';
import { executeReceiveGoodsInTx } from './receiveHelpers.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../middleware/idempotencyKey.js').IdempotentCompletion} IdempotentCompletion */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ListPurchaseOrdersQuery} ListPurchaseOrdersQuery */
/** @typedef {import('../../types/requests.js').ReceiveGoodsInput} ReceiveGoodsInput */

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
   *   requestId?: string | null | undefined,
   *   completeIdempotency?: IdempotentCompletion
   * }} params
   */
  async convertToPo({ completeIdempotency = null, ...params }) {
    return withTransaction(async (session) => {
      const po = await executeConvertToPoInTx(params, session);
      await completeIdempotency?.(session, po);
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
   *   requestId?: string | null | undefined,
   *   completeIdempotency?: IdempotentCompletion
   * }} params
   */
  async receiveGoods({ completeIdempotency = null, ...params }) {
    return withTransaction(async (session) => {
      const result = await executeReceiveGoodsInTx(params, session);
      await completeIdempotency?.(session, result);
      return result;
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
      // K4: as for a cancel, a shipment on its way would be counted for a closed order.
      if (
        await shipmentRepository.existsForPurchaseOrder(
          { orgId, purchaseOrderId: po._id },
          { active: true },
          session
        )
      ) {
        throw new AppError(
          409,
          'IN_USE',
          'Purchase order has a shipment on its way; close it once the shipment is delivered'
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
      if (!updated) throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');

      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'purchase_order.close',
          resource: 'purchase_orders',
          resourceId: po._id,
          details: { poNumber: po.poNumber, version: updated.version },
        },
        session
      );

      return updated;
    });
  },
};
