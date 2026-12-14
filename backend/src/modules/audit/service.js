// Purpose: Business rules for audit; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { auditRepository } from './repository.js';
import { buildPaginationMeta } from '../../utils/pagination.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ListAuditQuery} ListAuditQuery */

export const auditService = {
  /**
   * @param {{
   *   orgId: IdLike,
   *   actorUserId: IdLike,
   *   actorRole: UserRole | 'system_worker' | 'public',
   *   action: string,
   *   resource: string,
   *   resourceId?: IdLike | null | undefined,
   *   details?: Record<string, unknown> | null | undefined,
   *   requestId?: string | null | undefined
   * }} entry
   * @param {MongoSession | null} [session]
   */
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

  /**
   * @param {ListAuditQuery & { orgId: IdLike }} params
   */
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
