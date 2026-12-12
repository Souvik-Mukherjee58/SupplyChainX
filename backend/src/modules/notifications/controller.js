import { sendSuccess } from '../../utils/envelope.js';
import { notificationService } from './service.js';

export const notificationController = {
  async list(req, res) {
    const result = await notificationService.list({
      orgId: req.user.orgId,
      ...req.query,
    });
    return sendSuccess(
      res,
      { notifications: result.items, unreadCount: result.unreadCount },
      result.meta
    );
  },

  async markRead(req, res) {
    const updated = await notificationService.markRead({
      orgId: req.user.orgId,
      id: req.params.id,
      actorUserId: req.user.userId,
    });
    return sendSuccess(res, updated);
  },

  async markAllRead(req, res) {
    const result = await notificationService.markAllRead({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
    });
    return sendSuccess(res, result);
  },
};
