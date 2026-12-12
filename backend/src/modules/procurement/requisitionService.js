// @ts-check
import crypto from 'node:crypto';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { productRepository } from '../products/repository.js';
import { warehouseRepository } from '../warehouses/repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { canTransitionRequisition } from './schema.js';
import { procurementRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateRequisitionInput} CreateRequisitionInput */
/** @typedef {import('../../types/requests.js').ListRequisitionsQuery} ListRequisitionsQuery */

/** @param {string} prefix */
export function genProcurementCode(prefix) {
  const ts = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rnd}`;
}

export const requisitionService = {
  /** @param {ListRequisitionsQuery & { orgId: IdLike }} params */
  async listRequisitions({ orgId, page, limit, status }) {
    const { items, total } = await procurementRepository.findRequisitionsPaginated({
      orgId,
      page,
      limit,
      status,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {{ orgId: IdLike, id: string }} params */
  async getRequisition({ orgId, id }) {
    const doc = await procurementRepository.findRequisitionByIdPopulated(id, orgId);
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Requisition not found');
    return doc;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateRequisitionInput,
   *   requestId?: string | null | undefined
   * }} params
   */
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
          reqNumber: genProcurementCode('REQ'),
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

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: string,
   *   version: number,
   *   reason?: string | undefined,
   *   requestId?: string | null | undefined
   * }} params
   */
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
};
