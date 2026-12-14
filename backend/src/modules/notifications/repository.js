// Purpose: Persistence for notifications; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { Notification } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const notificationRepository = {
  /**
   * @param {Record<string, unknown>} doc
   * @param {MongoSession | null} [session]
   */
  async create(doc, session = null) {
    const [created] = await Notification.create([doc], session ? { session } : undefined);
    if (!created) throw new Error('Failed to create notification');
    return created.toObject();
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   page: number,
   *   limit: number,
   *   unreadOnly?: boolean | undefined,
   *   type?: string | undefined,
   *   since?: Date | string | undefined
   * }} params
   */
  async findPaginated({ orgId, page, limit, unreadOnly, type, since }) {
    const filter = scopedOrgFilter(orgId, {
      ...(unreadOnly ? { isRead: false } : {}),
      ...(type ? { type } : {}),
      ...(since ? { createdAt: { $gt: since } } : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments(scopedOrgFilter(orgId, { isRead: false })),
    ]);

    return { items, total, unreadCount };
  },

  /**
   * @param {{ orgId: IdLike, since?: Date | string | null | undefined, limit?: number }} params
   */
  async findSince({ orgId, since, limit = 50 }) {
    const filter = scopedOrgFilter(orgId, since ? { createdAt: { $gt: new Date(since) } } : {});
    return Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  },

  /**
   * @param {string} id
   * @param {IdLike} orgId
   * @param {IdLike} userId
   * @param {MongoSession | null} [session]
   */
  async markReadByIdAndOrg(id, orgId, userId, session = null) {
    return Notification.findOneAndUpdate(
      scopedByIdFilter(id, orgId),
      {
        $set: {
          isRead: true,
          readAt: new Date(),
          readByUserId: userId,
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * @param {IdLike} orgId
   * @param {IdLike} userId
   * @param {MongoSession | null} [session]
   */
  async markAllReadByOrg(orgId, userId, session = null) {
    const result = await Notification.updateMany(
      scopedOrgFilter(orgId, { isRead: false }),
      {
        $set: {
          isRead: true,
          readAt: new Date(),
          readByUserId: userId,
        },
      },
      session ? { session } : undefined
    );
    return result.modifiedCount ?? 0;
  },
};
