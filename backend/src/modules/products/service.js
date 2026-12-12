// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from '../suppliers/repository.js';
import { productRepository } from './repository.js';

export const productService = {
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

  async getById({ orgId, id }) {
    const product = await productRepository.findByIdAndOrg(id, orgId);
    if (!product) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }
    return product;
  },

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
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'product.create',
          resource: 'products',
          resourceId: created._id,
          details: { sku: created.sku, name: created.name },
          requestId,
        },
        session
      );
      return created;
    });
  },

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
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'product.update',
          resource: 'products',
          resourceId: updated._id,
          details: data,
          requestId,
        },
        session
      );
      return updated;
    });
  },

  async remove({ orgId, actorUserId, actorRole, id, requestId }) {
    return withTransaction(async (session) => {
      const deleted = await productRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Product not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'product.delete',
          resource: 'products',
          resourceId: deleted._id,
          details: { sku: deleted.sku },
          requestId,
        },
        session
      );
      return { deleted: true, id: deleted._id.toString() };
    });
  },
};
