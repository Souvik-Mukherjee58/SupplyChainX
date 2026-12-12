import { sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import { productService } from './service.js';

export const productController = {
  async list(req, res) {
    const result = await productService.list({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async getById(req, res) {
    const item = await productService.getById({
      orgId: req.user.orgId,
      id: req.validated.params.id,
    });
    return sendSuccess(res, item);
  },

  async create(req, res) {
    const created = await productService.create({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      data: req.validated.body,
      requestId: req.id,
    });
    return sendSuccess(res, created, {}, 201);
  },

  async update(req, res) {
    const updated = await productService.update({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      data: req.validated.body,
      requestId: req.id,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
    return sendSuccess(res, updated);
  },

  async remove(req, res) {
    const result = await productService.remove({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      requestId: req.id,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
    return sendSuccess(res, result);
  },
};
