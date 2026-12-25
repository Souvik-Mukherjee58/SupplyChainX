// Purpose: Business rules for products; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { referenceRepository } from '../procurement/references.repository.js';
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { balanceRepository } from '../inventory/balance.repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { productRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').CreateProductInput} CreateProductInput */
/** @typedef {import('../../types/requests.js').UpdateProductInput} UpdateProductInput */
/** @typedef {import('../../types/requests.js').ListProductsQuery} ListProductsQuery */

export const productService = {
  /** @param {ListProductsQuery & { orgId: IdLike }} params */
  async list({ orgId, page, limit, search, category }) {
    const { items, total } = await productRepository.findPaginated({
      orgId,
      page,
      limit,
      search,
      category,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  /** @param {{ orgId: IdLike, id: string }} params */
  async getById({ orgId, id }) {
    const product = await productRepository.findByIdAndOrg(id, orgId);
    if (!product) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }
    return product;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole,
   *   data: CreateProductInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async create({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      if (data.preferredSupplierId) {
        const supplier = await supplierRepository.findByIdAndOrg(
          data.preferredSupplierId,
          orgId,
          session
        );
        if (!supplier) {
          throw new AppError(404, 'NOT_FOUND', 'Preferred supplier not found');
        }
      }

      const created = await productRepository.create({ ...data, orgId }, session);
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'product.create',
          resource: 'products',
          resourceId: created._id,
          details: { sku: created.sku, name: created.name },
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
   *   data: UpdateProductInput,
   *   requestId?: string | null | undefined
   * }} params
   */
  async update({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      if (data.preferredSupplierId) {
        const supplier = await supplierRepository.findByIdAndOrg(
          data.preferredSupplierId,
          orgId,
          session
        );
        if (!supplier) {
          throw new AppError(404, 'NOT_FOUND', 'Preferred supplier not found');
        }
      }

      const updated = await productRepository.updateByIdAndOrg(id, orgId, data, session);
      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Product not found');
      }
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        { action: 'product.update', resource: 'products', resourceId: updated._id, details: data },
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
      // Audit A10: never strand stock or open orders.
      if (await referenceRepository.isInUse({ orgId, productId: id }, session)) {
        throw new AppError(
          409,
          'IN_USE',
          'Product still holds stock or is referenced by an open order'
        );
      }
      const deleted = await productRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Product not found');
      }
      // F30: its empty balances go with it, so balance pages count only what they can show.
      await balanceRepository.deleteEmptyBalances({ orgId, productId: id }, session);
      await auditService.recordFor(
        { orgId, actorUserId, actorRole, requestId },
        {
          action: 'product.delete',
          resource: 'products',
          resourceId: deleted._id,
          details: { sku: deleted.sku },
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },
};
