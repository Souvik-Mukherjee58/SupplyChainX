// Purpose: Business rules for notifications; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { notificationRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/requests.js').ListNotificationsQuery} ListNotificationsQuery */

export const notificationService = {
  /**
   * Notifications addressed to the reader's role, with the reader's own read state (F14).
   * @param {ListNotificationsQuery & { orgId: IdLike, role: string, userId: IdLike }} params
   */
  async list({ orgId, role, userId, page, limit, unreadOnly, type, since }) {
    const { items, total, unreadCount } = await notificationRepository.findPaginated({
      orgId,
      role,
      userId,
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

  /**
   * @param {{ orgId: IdLike, id: string, actorUserId: IdLike, actorRole: string }} params
   */
  async markRead({ orgId, id, actorUserId, actorRole }) {
    const updated = await notificationRepository.markReadForUser(id, {
      orgId,
      role: actorRole,
      userId: actorUserId,
    });
    if (!updated) {
      // Also when it exists but is addressed to other roles: its existence is not revealed.
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
    return updated;
  },

  /**
   * @param {{ orgId: IdLike, actorUserId: IdLike, actorRole: string }} params
   */
  async markAllRead({ orgId, actorUserId, actorRole }) {
    const modifiedCount = await notificationRepository.markAllReadForUser({
      orgId,
      role: actorRole,
      userId: actorUserId,
    });
    return { modifiedCount };
  },

  /**
   * @param {{
   *   orgId: IdLike,
   *   type: 'low_stock_reorder' | 'shipment_delayed' | 'anomaly_alert' | 'system',
   *   severity?: 'info' | 'warning' | 'critical',
   *   title: string,
   *   message: string,
   *   recipientRoles: string[],
   *   entityType?: string | null | undefined,
   *   entityId?: IdLike | null | undefined,
   *   metadata?: Record<string, unknown>
   * }} payload
   * @param {{
   *   session?: MongoSession | null | undefined,
   *   emitFn?: ((orgId: string, event: string, doc: unknown) => Promise<void>) | null | undefined
   * }} [options]
   */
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
