// @ts-check
import { auditRepository } from './repository.js';
import { buildPaginationMeta } from '../../utils/pagination.js';

export const auditService = {
  async record(
    {
      orgId,
      actorUserId,
      actorRole,
      action,
      resource,
      resourceId = null,
      details = null,
      requestId = null,
    },
    session = null
  ) {
    return auditRepository.create(
      {
        orgId,
        actorUserId,
        actorRole,
        action,
        resource,
        resourceId: resourceId ? String(resourceId) : null,
        details,
        requestId,
      },
      session
    );
  },

  async list({ orgId, page, limit, resource, action }) {
    const { items, total } = await auditRepository.findPaginated({
      orgId,
      page,
      limit,
      resource,
      action,
    });
    return {
      items,
      meta: buildPaginationMeta({ page, limit, total }),
    };
  },
};
