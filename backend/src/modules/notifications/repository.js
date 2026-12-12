// @ts-check
import { Notification } from './model.js';

export const notificationRepository = {
  async create(doc, session = null) {
    const [created] = await Notification.create([doc], session ? { session } : undefined);
    return created.toObject();
  },

  async findPaginated({ orgId, page, limit, unreadOnly, type, since }) {
    const filter = { orgId };
    if (unreadOnly) filter.isRead = false;
    if (type) filter.type = type;
    if (since) filter.createdAt = { $gt: since };

    const skip = (page - 1) * limit;
    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
      Notification.countDocuments({ orgId, isRead: false }),
    ]);

    return { items, total, unreadCount };
  },

  async findSince({ orgId, since, limit = 50 }) {
    const filter = { orgId };
    if (since) {
      filter.createdAt = { $gt: new Date(since) };
    }
    return Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  },

  async markReadByIdAndOrg(id, orgId, userId, session = null) {
    return Notification.findOneAndUpdate(
      { _id: id, orgId },
      {
        $set: {
          isRead: true,
          readAt: new Date(),
          readByUserId: userId,
        },
      },
      { returnDocument: 'after', session }
    ).lean();
  },

  async markAllReadByOrg(orgId, userId, session = null) {
    const result = await Notification.updateMany(
      { orgId, isRead: false },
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
