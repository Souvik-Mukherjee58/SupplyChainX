import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { auditService } from '../audit/service.js';
import { supplierRepository } from './repository.js';

export const supplierService = {
  async list({ orgId, page, limit, search, category }) {
    const { items, total } = await supplierRepository.findPaginated({
      orgId,
      page,
      limit,
      search,
      category,
    });
    return { items, meta: buildPaginationMeta({ page, limit, total }) };
  },

  async getById({ orgId, id }) {
    const supplier = await supplierRepository.findByIdAndOrg(id, orgId);
    if (!supplier) {
      throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
    }
    return supplier;
  },

  async create({ orgId, actorUserId, actorRole, data, requestId }) {
    return withTransaction(async (session) => {
      const created = await supplierRepository.create({ ...data, orgId }, session);
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.create',
          resource: 'suppliers',
          resourceId: created._id,
          details: { code: created.code, name: created.name },
          requestId,
        },
        session
      );
      return created;
    });
  },

  async update({ orgId, actorUserId, actorRole, id, data, requestId }) {
    return withTransaction(async (session) => {
      const updated = await supplierRepository.updateByIdAndOrg(id, orgId, data, session);
      if (!updated) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.update',
          resource: 'suppliers',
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
      const deleted = await supplierRepository.deleteByIdAndOrg(id, orgId, session);
      if (!deleted) {
        throw new AppError(404, 'NOT_FOUND', 'Supplier not found');
      }
      await auditService.record(
        {
          orgId,
          actorUserId,
          actorRole,
          action: 'supplier.delete',
          resource: 'suppliers',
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
