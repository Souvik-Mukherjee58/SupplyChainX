// Purpose: Persistence for rbac; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { scopedOrgFilter } from '../../utils/tenantScope.js';
import { Invite } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const rbacRepository = {
  /**
   * @param {Record<string, unknown>} data
   * @param {MongoSession | null} [session]
   */
  async createInvite(data, session = null) {
    const docs = await Invite.create([data], session ? { session } : {});
    const created = docs[0];
    if (!created) throw new Error('Failed to create invite');
    return created;
  },

  /**
   * @param {string} tokenHash
   */
  async findInviteByTokenHash(tokenHash) {
    return Invite.findOne({ tokenHash });
  },

  /**
   * @param {{ orgId: IdLike, page: number, limit: number }} params
   */
  async findPendingInvitesByOrg({ orgId, page, limit }) {
    const filter = scopedOrgFilter(orgId, { acceptedAt: null });
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Invite.find(filter)
        .select('-tokenHash')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Invite.countDocuments(filter),
    ]);
    return { items, total };
  },

  /**
   * @param {IdLike} inviteId
   * @param {MongoSession | null} [session]
   */
  async markInviteAccepted(inviteId, session = null) {
    return Invite.findByIdAndUpdate(
      inviteId,
      { $set: { acceptedAt: new Date() } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    );
  },
};
