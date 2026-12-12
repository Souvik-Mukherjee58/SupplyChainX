import { sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import { inventoryService } from './service.js';

export const inventoryController = {
  async listBalances(req, res) {
    const result = await inventoryService.listBalances({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async listMovements(req, res) {
    const result = await inventoryService.listMovements({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async createMovement(req, res) {
    const result = await inventoryService.recordMovement({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      data: req.validated.body,
      requestId: req.id,
    });
    const onOutboxEvents = req.app?.locals?.onOutboxEvents;
    if (typeof onOutboxEvents === 'function' && result.outboxEvents?.length > 0) {
      await onOutboxEvents(result.outboxEvents);
    }
    await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
    return sendSuccess(res, result, {}, 201);
  },
};
