// Purpose: Business rules for warehouses; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { warehouseRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateWarehouseInput} CreateWarehouseInput */
/** @typedef {import('../../types/requests.js').UpdateWarehouseInput} UpdateWarehouseInput */

export const warehouseService = {
  /** @param {{ orgId: IdLike, page: number, limit: number, search?: string | undefined }} params */
  async list({ orgId, page, limit, search }) {
    const { items, total } = await warehouseRepository.findPaginated({
      orgId,
      page,
      limit,
      search,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {{ orgId: IdLike, id: string }} params */
  async getById({ orgId, id }) {
    const warehouse = await warehouseRepository.findByIdAndOrg(id, orgId);
    if (!warehouse) {
      throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
    }
    return warehouse;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateWarehouseInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async create({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const created = await warehouseRepository.create({ ...data, orgId }, session);
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'warehouse.create',
          resource: 'warehouses',
          resourceId: created._id,
          details: { code: created.code, name: created.name },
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
   *   data: UpdateWarehouseInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async update({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      const updated = await warehouseRepository.updateByIdAndOrg(id, orgId, data, session);
      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'warehouse.update',
          resource: 'warehouses',
          resourceId: updated._id,
          details: data,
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
   *   requestId?: string | null | undefined
   * }} params
   */
  async remove({ orgId, actorUserId, actorRole, id, requestId }) {
    return withTransaction(async (session) => {
      const deleted = await warehouseRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'warehouse.delete',
          resource: 'warehouses',
          resourceId: deleted._id,
          details: { code: deleted.code },
          requestId,
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },
};
