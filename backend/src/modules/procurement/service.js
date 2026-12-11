import crypto from 'node:crypto';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { productRepository } from '../products/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { inventoryService } from '../inventory/service.js';
import { canTransitionPo, canTransitionRequisition } from './schema.js';
import { procurementRepository } from './repository.js';

function genCode(prefix) {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rnd}`;
}

export const procurementService = {
  async listRequisitions({ orgId, page, limit, status }) {
    const { items, total } = await procurementRepository.findRequisitionsPaginated({
      orgId,
      page,
      limit,
      status,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  async getRequisition({ orgId, id }) {
    const doc = await procurementRepository.findRequisitionByIdPopulated(id, orgId);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
    return doc;
  },

  async createRequisition({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const warehouse = await warehouseRepository.findByIdAndOrg(data.warehouseId, orgId, session);
      if (!warehouse) throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');

      if (data.supplierId) {
        const supplier = await supplierRepository.findByIdAndOrg(data.supplierId, orgId, session);
        if (!supplier) throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }

      const resolvedItems = [];
      let totalAmountPaise = 0;

      for (const item of data.items) {
        const product = await productRepository.findByIdAndOrg(item.productId, orgId, session);
        if (!product) throw new AppError(404, 'NOT_FOUND', 'Product not found');
        const unitCostPaise = item.unitCostPaise ?? product.unitCostPaise;
        const lineTotalPaise = item.quantity * unitCostPaise;
        totalAmountPaise += lineTotalPaise;
        resolvedItems.push({
          productId: product._id,
          sku: product.sku,
          name: product.name,
          quantity: item.quantity,
          unitCostPaise,
          lineTotalPaise,
        });
      }

      const status = data.submit ? 'SUBMITTED' : 'DRAFT';
      const created = await procurementRepository.createRequisition(
        {
          orgId,
          reqNumber: genCode('REQ'),
          warehouseId: warehouse._id,
          supplierId: data.supplierId || null,
          requesterId: actorUserId,
          items: resolvedItems,
          totalAmountPaise,
          status,
          notes: data.notes || '',
          version: 1,
        },
        session
      );

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'requisition.create',
          resource: 'requisitions',
          resourceId: created._id,
          details: { reqNumber: created.reqNumber, status, totalAmountPaise },
          requestId,
        },
        session
      );

      return created;
    });
  },

  async submitRequisition({ orgId, actorUserId, actorRole, id, version, requestId }) {
    return withTransaction(async (session) => {
      const current = await procurementRepository.findRequisitionByIdAndOrg(id, orgId, session);
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
      if (current.version !== version) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }
      if (!canTransitionRequisition(current.status, 'SUBMITTED')) {
        throw new AppError(
          409,
          'INVALID_TRANSITION',
          `Cannot transition requisition from ${current.status} to SUBMITTED`
        );
      }

      const updated = await procurementRepository.updateRequisitionVersioned(
        {
          id,
          orgId,
          expectedVersion: version,
          expectedStatus: current.status,
          updates: { status: 'SUBMITTED' },
        },
        session
      );
      if (!updated) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'requisition.submit',
          resource: 'requisitions',
          resourceId: updated._id,
          details: { reqNumber: updated.reqNumber, version: updated.version },
          requestId,
        },
        session
      );

      return updated;
    });
  },

  async approveRequisition({ orgId, actorUserId, actorRole, id, version, requestId }) {
    return withTransaction(async (session) => {
      const current = await procurementRepository.findRequisitionByIdAndOrg(id, orgId, session);
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
      if (current.version !== version) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }

      if (!canTransitionRequisition(current.status, 'APPROVED')) {
        throw new AppError(
          409,
          'INVALID_TRANSITION',
          `Cannot transition requisition from ${current.status} to APPROVED`
        );
      }

      if (String(current.requesterId) === String(actorUserId)) {
        throw new AppError(
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Approver cannot be the same user as requester'
        );
      }

      const updated = await procurementRepository.updateRequisitionVersioned(
        {
          id,
          orgId,
          expectedVersion: version,
          expectedStatus: current.status,
          updates: { status: 'APPROVED', approverId: actorUserId },
        },
        session
      );
      if (!updated) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'requisition.approve',
          resource: 'requisitions',
          resourceId: updated._id,
          details: { reqNumber: updated.reqNumber, version: updated.version },
          requestId,
        },
        session
      );

      return updated;
    });
  },

  async rejectRequisition({ orgId, actorUserId, actorRole, id, version, reason, requestId }) {
    return withTransaction(async (session) => {
      const current = await procurementRepository.findRequisitionByIdAndOrg(id, orgId, session);
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
      if (current.version !== version) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }

      if (!canTransitionRequisition(current.status, 'REJECTED')) {
        throw new AppError(
          409,
          'INVALID_TRANSITION',
          `Cannot transition requisition from ${current.status} to REJECTED`
        );
      }

      if (String(current.requesterId) === String(actorUserId)) {
        throw new AppError(
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Approver cannot reject their own requisition'
        );
      }

      const updated = await procurementRepository.updateRequisitionVersioned(
        {
          id,
          orgId,
          expectedVersion: version,
          expectedStatus: current.status,
          updates: { status: 'REJECTED', approverId: actorUserId, rejectionReason: reason || '' },
        },
        session
      );
      if (!updated) {
        throw new AppError(409, 'CONFLICT', 'Requisition was modified concurrently');
      }

      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'requisition.reject',
          resource: 'requisitions',
          resourceId: updated._id,
          details: { reqNumber: updated.reqNumber, reason: reason || '' },
          requestId,
        },
        session
      );

      return updated;
    });
  },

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
          poNumber: genCode('PO'),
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

  async listPurchaseOrders({ orgId, page, limit, status }) {
    const { items, total } = await procurementRepository.findPurchaseOrdersPaginated({
      orgId,
      page,
      limit,
      status,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  async getPurchaseOrder({ orgId, id }) {
    const po = await procurementRepository.findPurchaseOrderByIdPopulated(id, orgId);
    if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
    const receipts = await procurementRepository.findGoodsReceiptsByPo({
      orgId,
      purchaseOrderId: id,
    });
    return { ...po, receipts };
  },

  async receiveGoods({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      const po = await procurementRepository.findPurchaseOrderByIdAndOrg(id, orgId, session);
      if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
      if (po.version !== data.version) {
        throw new AppError(409, 'CONFLICT', 'Purchase order was modified concurrently');
      }

      if (
        !canTransitionPo(po.status, 'PARTIALLY_RECEIVED') &&
        !canTransitionPo(po.status, 'RECEIVED')
      ) {
        throw new AppError(
          409,
          'INVALID_TRANSITION',
          `Cannot receive goods for purchase order in status ${po.status}`
        );
      }

      const receivedAt = data.receivedAt ? new Date(data.receivedAt) : new Date();
      const receiptNumber = genCode('GRN');
      const itemsMap = new Map(po.items.map((item) => [item.productId.toString(), { ...item }]));

      const receiptItems = [];
      let totalCostPaise = 0;

      for (const reqItem of data.items) {
        const poItem = itemsMap.get(reqItem.productId);
        if (!poItem) {
          throw new AppError(400, 'INVALID_RECEIPT_ITEM', 'Product is not part of this PO');
        }
        if (poItem.receivedQty + reqItem.quantityReceived > poItem.orderedQty) {
          throw new AppError(
            400,
            'OVER_RECEIPT',
            `Cannot receive more than ordered quantity for SKU ${poItem.sku}`
          );
        }

        poItem.receivedQty += reqItem.quantityReceived;
        const lineTotalPaise = reqItem.quantityReceived * poItem.unitCostPaise;
        totalCostPaise += lineTotalPaise;

        receiptItems.push({
          productId: poItem.productId,
          quantityReceived: reqItem.quantityReceived,
          unitCostPaise: poItem.unitCostPaise,
          lineTotalPaise,
        });

        await inventoryService.recordMovement(
          {
            orgId,
            actorUserId,
            actorRole,
            data: {
              type: 'receipt',
              productId: poItem.productId.toString(),
              warehouseId: po.warehouseId.toString(),
              quantity: reqItem.quantityReceived,
              unitCostPaise: poItem.unitCostPaise,
              referenceType: 'goods_receipt',
              referenceId: receiptNumber,
              notes: data.notes || `Goods receipt for ${po.poNumber}`,
            },
            requestId,
          },
          session
        );
      }

      const updatedItems = Array.from(itemsMap.values());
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
