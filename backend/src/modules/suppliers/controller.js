import { sendSuccess } from '../../utils/envelope.js';
import { supplierService } from './service.js';

export const supplierController = {
  async list(req, res) {
    const result = await supplierService.list({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async getById(req, res) {
    const item = await supplierService.getById({
      orgId: req.user.orgId,
      id: req.validated.params.id,
    });
    return sendSuccess(res, item);
  },

  async create(req, res) {
    const created = await supplierService.create({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      data: req.validated.body,
      requestId: req.id,
    });
    return sendSuccess(res, created, {}, 201);
  },

  async update(req, res) {
    const updated = await supplierService.update({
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
    const result = await supplierService.remove({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      requestId: req.id,
    });
    return sendSuccess(res, result);
  },
};
