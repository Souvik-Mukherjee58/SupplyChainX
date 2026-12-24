// Purpose: Business rules for inventory; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { computeAvgCostPaise, computeProportionalValuePaise } from '../../utils/money.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { inventoryRepository } from './repository.js';
import { executeMovementInSession } from './movementHelpers.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../middleware/idempotencyKey.js').IdempotentCompletion} IdempotentCompletion */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateMovementInput} CreateMovementInput */
/** @typedef {import('../../types/requests.js').ListBalancesQuery} ListBalancesQuery */
/** @typedef {import('../../types/requests.js').ListMovementsQuery} ListMovementsQuery */

export { computeAvgCostPaise, computeProportionalValuePaise };

export const inventoryService = {
  /** @param {ListBalancesQuery & { orgId: IdLike }} params */
  async listBalances({ orgId, page, limit, warehouseId, productId, lowStockOnly }) {
    const { items: raw, total } = await inventoryRepository.findBalancesPaginated({
      orgId,
      page,
      limit,
      warehouseId,
      productId,
      lowStockOnly,
    });
    const items = raw.flatMap((b) => {
      if (
        typeof b.productId !== 'object' ||
        b.productId === null ||
        !('sku' in b.productId) ||
        typeof b.warehouseId !== 'object' ||
        b.warehouseId === null ||
        !('code' in b.warehouseId)
      ) {
        return [];
      }
      const product = b.productId;
      const warehouse = b.warehouseId;
      return [
        {
          _id: b._id,
          orgId: b.orgId,
          product,
          warehouse,
          quantity: b.quantity,
          totalValuePaise: b.totalValuePaise,
          avgCostPaise: b.avgCostPaise,
          isLowStock: b.quantity <= (product.reorderPoint ?? 0),
          updatedAt: b.updatedAt,
        },
      ];
    });

    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {ListMovementsQuery & { orgId: IdLike }} params */
  async listMovements({ orgId, page, limit, warehouseId, productId, type }) {
    const { items, total } = await inventoryRepository.findMovementsPaginated({
      orgId,
      page,
      limit,
      warehouseId,
      productId,
      type,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateMovementInput,
   *   requestId?: string | null | undefined,
   *   completeIdempotency?: IdempotentCompletion
   * }} params
   * @param {MongoSession | null} [externalSession]
   */
  async recordMovement({ completeIdempotency = null, ...params }, externalSession = null) {
    if (externalSession) return executeMovementInSession(params, externalSession);
    return withTransaction(async (session) => {
      const result = await executeMovementInSession(params, session);
      await completeIdempotency?.(session, result);
      return result;
    });
  },
};
