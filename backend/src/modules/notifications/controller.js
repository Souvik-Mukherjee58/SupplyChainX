// Purpose: HTTP adapter for notifications: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/envelope.js';
import { listNotificationsQuerySchema } from './schema.js';
import { notificationService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const notificationController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async list(req, res) {
    const query = getValidated(req, 'query', listNotificationsQuerySchema);
    const result = await notificationService.list({
      orgId: req.user?.orgId ?? '',
      role: req.user?.role ?? '',
      userId: req.user?.userId ?? '',
      ...query,
    });
    return sendSuccess(
      res,
      { notifications: result.items, unreadCount: result.unreadCount },
      result.meta
    );
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async markRead(req, res) {
    const updated = await notificationService.markRead({
      orgId: req.user?.orgId ?? '',
      id: String(req.params['id'] ?? ''),
      actorUserId: req.user?.userId ?? '',
      actorRole: req.user?.role ?? '',
    });
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async markAllRead(req, res) {
    const result = await notificationService.markAllRead({
      orgId: req.user?.orgId ?? '',
      actorUserId: req.user?.userId ?? '',
      actorRole: req.user?.role ?? '',
    });
    return sendSuccess(res, result);
  },
};
