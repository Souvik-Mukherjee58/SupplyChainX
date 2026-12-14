// Purpose: Persistence for audit; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { scopedOrgFilter } from '../../utils/tenantScope.js';
import { AuditLog } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const auditRepository = {
  /**
   * @param {Record<string, unknown>} entry
   * @param {MongoSession | null} [session]
   */
  async create(entry, session = null) {
    const docs = await AuditLog.create([entry], session ? { session } : undefined);
    const created = docs[0];
    if (!created) throw new Error('Failed to create audit log entry');
    return created;
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   page: number,
   *   limit: number,
   *   resource?: string | undefined,
   *   action?: string | undefined
   * }} params
   */
  async findPaginated({ orgId, page, limit, resource, action }) {
    const filter = scopedOrgFilter(orgId, {
      ...(resource ? { resource } : {}),
      ...(action ? { action } : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ]);

    return { items, total };
  },
};
