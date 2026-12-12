// @ts-check
import { AppError } from '../../utils/envelope.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { notificationRepository } from './repository.js';

export const notificationService = {
  async list({ orgId, page, limit, unreadOnly, type, since }) {
    const { items, total, unreadCount } = await notificationRepository.findPaginated({
      orgId,
      page,
      limit,
      unreadOnly,
      type,
      since,
    });
    return {
      items,
      unreadCount,
      meta: buildPaginationMeta({ page, limit, total }),
    };
  },

  async markRead({ orgId, id, actorUserId }) {
    const updated = await notificationRepository.markReadByIdAndOrg(id, orgId, actorUserId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
    return updated;
  },

  async markAllRead({ orgId, actorUserId }) {
    const modifiedCount = await notificationRepository.markAllReadByOrg(orgId, actorUserId);
    return { modifiedCount };
  },

  async createAndDispatch(
    {
      orgId,
      type,
      severity = 'info',
      title,
      message,
      recipientRoles,
      entityType = null,
      entityId = null,
      metadata = {},
    },
    { session = null, emitFn = null } = {}
  ) {
    const created = await notificationRepository.create(
      {
        orgId,
        type,
        severity,
        title,
        message,
        recipientRoles,
        entityType,
        entityId: entityId ? String(entityId) : null,
        metadata,
      },
      session
    );

    if (typeof emitFn === 'function') {
      await emitFn(String(orgId), 'notification:created', created);
    }

    return created;
  },
};
