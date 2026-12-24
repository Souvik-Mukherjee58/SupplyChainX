// Purpose: Persistence for notifications; the only layer allowed to touch its Mongoose models, and every query is org-scoped. A reader sees only notifications addressed to their role, with their own read state (F14).
// @ts-check
import mongoose from 'mongoose';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { Notification } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

/**
 * Who is reading: the role decides which notifications they see, the user id their read state.
 * @typedef {{ orgId: IdLike, role: string, userId: IdLike }} Reader
 */

const asObjectId = (/** @type {IdLike} */ id) => new mongoose.Types.ObjectId(String(id));

/** @param {IdLike} userId */
const unreadBy = (userId) => ({ 'reads.userId': { $ne: asObjectId(userId) } });

/**
 * What a reader may see: notifications for them alone, or for their role when not for one user
 * (F14, G2).
 * @param {string} role
 * @param {IdLike} userId
 */
const visibleTo = (role, userId) => ({
  $or: [{ recipientUserId: asObjectId(userId) }, { recipientUserId: null, recipientRoles: role }],
});

/**
 * Record one user's read. The per-user state is `reads`. The old org-wide fields keep a
 * backward-compatible meaning for anything reading the raw document: "read by at least one
 * user", with the last reader; responses never use them.
 * @param {IdLike} userId
 */
function readUpdate(userId) {
  const readAt = new Date();
  const reader = asObjectId(userId);
  return {
    $push: { reads: { userId: reader, readAt } },
    $set: { isRead: true, readAt, readByUserId: reader },
  };
}

/**
 * The notification as this reader sees it: the response keeps its isRead/readAt/readByUserId
 * shape, now meaning "read by me". The per-user list itself is not returned.
 * @param {Record<string, any>} doc
 * @param {IdLike} userId
 */
function presentFor(doc, userId) {
  const { reads = [], ...rest } = doc;
  delete rest['readStateMigrated'];
  const mine = reads.find((/** @type {any} */ r) => String(r.userId) === String(userId));
  return {
    ...rest,
    isRead: Boolean(mine),
    readAt: mine?.readAt ?? null,
    readByUserId: mine ? mine.userId : null,
  };
}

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
   * @param {Reader & {
   *   page: number,
   *   limit: number,
   *   unreadOnly?: boolean | undefined,
   *   type?: string | undefined,
   *   since?: Date | string | undefined
   * }} params
   */
  async findPaginated({ orgId, role, userId, page, limit, unreadOnly, type, since }) {
    const visible = visibleTo(role, userId);
    const filter = scopedOrgFilter(orgId, {
      ...visible,
      ...(unreadOnly ? unreadBy(userId) : {}),
      ...(type ? { type } : {}),
      ...(since ? { createdAt: { $gt: since } } : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments(scopedOrgFilter(orgId, { ...visible, ...unreadBy(userId) })),
    ]);

    return { items: items.map((n) => presentFor(n, userId)), total, unreadCount };
  },

  /**
   * Missed notifications for a reconnecting socket.
   * @param {{ orgId: IdLike, role: string, userId?: IdLike | null, since?: Date | string | null | undefined, limit?: number }} params
   */
  async findSince({ orgId, role, userId = null, since, limit = 50 }) {
    const filter = scopedOrgFilter(orgId, {
      ...(userId ? visibleTo(role, userId) : { recipientUserId: null, recipientRoles: role }),
      ...(since ? { createdAt: { $gt: new Date(since) } } : {}),
    });
    const items = await Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return items.map((n) => presentFor(n, userId ?? ''));
  },

  /**
   * Mark one notification read for this reader; null if it is not theirs to see.
   * @param {string} id
   * @param {Reader} reader
   * @param {MongoSession | null} [session]
   */
  async markReadForUser(id, { orgId, role, userId }, session = null) {
    const opts = session ? { session } : {};
    const visible = scopedByIdFilter(id, orgId, visibleTo(role, userId));
    await Notification.updateOne({ ...visible, ...unreadBy(userId) }, readUpdate(userId), opts);
    const doc = await Notification.findOne(visible, null, opts).lean();
    return doc ? presentFor(doc, userId) : null;
  },

  /**
   * Mark every notification this reader can see as read for them.
   * @param {Reader} reader
   * @param {MongoSession | null} [session]
   */
  async markAllReadForUser({ orgId, role, userId }, session = null) {
    const result = await Notification.updateMany(
      scopedOrgFilter(orgId, { ...visibleTo(role, userId), ...unreadBy(userId) }),
      readUpdate(userId),
      session ? { session } : undefined
    );
    return result.modifiedCount ?? 0;
  },
};
