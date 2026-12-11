import { sendSuccess } from '../../utils/envelope.js';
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
    return sendSuccess(res, result, {}, 201);
  },
};
