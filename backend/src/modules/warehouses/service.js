// Purpose: Business rules for warehouses; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { referenceRepository } from '../procurement/references.repository.js';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { balanceRepository } from '../inventory/balance.repository.js';
import { warehouseRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').OrgIdLike} OrgIdLike */
/** @typedef {import('../../types/common.js').WarehouseId} WarehouseId */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateWarehouseInput} CreateWarehouseInput */
/** @typedef {import('../../types/requests.js').UpdateWarehouseInput} UpdateWarehouseInput */

export const warehouseService = {
  /** @param {{ orgId: OrgIdLike, page: number, limit: number, search?: string | undefined }} params */
  async list({ orgId, page, limit, search }) {
    const { items, total } = await warehouseRepository.findPaginated({
      orgId,
      page,
      limit,
      search,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {{ orgId: OrgIdLike, id: WarehouseId }} params */
  async getById({ orgId, id }) {
    const warehouse = await warehouseRepository.findByIdAndOrg(id, orgId);
    if (!warehouse) {
      throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
    }
    return warehouse;
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateWarehouseInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async create({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const created = await warehouseRepository.create({ ...data, orgId }, session);
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'warehouse.create',
          resource: 'warehouses',
          resourceId: created._id,
          details: { code: created.code, name: created.name },
        },
        session
      );
      return created;
    });
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: WarehouseId,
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
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'warehouse.update',
          resource: 'warehouses',
          resourceId: updated._id,
          details: data,
        },
        session
      );
      return updated;
    });
  },

  /**
   * @param {{
   *   orgId: OrgIdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   id: WarehouseId,
   *   requestId?: string | null | undefined
   * }} params
   */
  async remove({ orgId, actorUserId, actorRole, id, requestId }) {
    return withTransaction(async (session) => {
      // Audit A10: never strand stock or open orders; K7, R4: nor a shipment on its way.
      if (await referenceRepository.isInUse({ orgId, warehouseId: id }, session)) {
        throw new AppError(
          409,
          'IN_USE',
          'Warehouse still holds stock, is referenced by an open order, or has a shipment on its way'
        );
      }
      const deleted = await warehouseRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
      }
      // F30: its empty balances go with it, so balance pages count only what they can show.
      await balanceRepository.deleteEmptyBalances({ orgId, warehouseId: id }, session);
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'warehouse.delete',
          resource: 'warehouses',
          resourceId: deleted._id,
          details: { code: deleted.code },
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },
};
