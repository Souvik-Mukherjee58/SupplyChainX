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
   * @param {ListNotificationsQuery & { orgId: IdLike }} params
   */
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

  /**
   * @param {{ orgId: IdLike, id: string, actorUserId: IdLike }} params
   */
  async markRead({ orgId, id, actorUserId }) {
    const updated = await notificationRepository.markReadByIdAndOrg(id, orgId, actorUserId);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    }
    return updated;
  },

  /**
   * @param {{ orgId: IdLike, actorUserId: IdLike }} params
   */
  async markAllRead({ orgId, actorUserId }) {
    const modifiedCount = await notificationRepository.markAllReadByOrg(orgId, actorUserId);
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
