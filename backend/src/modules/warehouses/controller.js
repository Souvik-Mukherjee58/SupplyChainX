import { sendSuccess } from '../../utils/envelope.js';
import { warehouseService } from './service.js';

export const warehouseController = {
  async list(req, res) {
    const result = await warehouseService.list({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async getById(req, res) {
    const item = await warehouseService.getById({
      orgId: req.user.orgId,
      id: req.validated.params.id,
    });
    return sendSuccess(res, item);
  },

  async create(req, res) {
    const created = await warehouseService.create({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      data: req.validated.body,
      requestId: req.id,
    });
    return sendSuccess(res, created, {}, 201);
  },

  async update(req, res) {
    const updated = await warehouseService.update({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      data: req.validated.body,
      requestId: req.id,
    });
    return sendSuccess(res, updated);
  },

  async remove(req, res) {
    const result = await warehouseService.remove({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      requestId: req.id,
    });
    return sendSuccess(res, result);
  },
};
