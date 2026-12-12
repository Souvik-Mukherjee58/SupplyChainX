import { sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import { procurementService } from './service.js';

export const procurementController = {
  async listRequisitions(req, res) {
    const result = await procurementService.listRequisitions({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async getRequisition(req, res) {
    const doc = await procurementService.getRequisition({
      orgId: req.user.orgId,
      id: req.validated.params.id,
    });
    return sendSuccess(res, doc);
  },

  async createRequisition(req, res) {
    const created = await procurementService.createRequisition({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      data: req.validated.body,
      requestId: req.id,
    });
    return sendSuccess(res, created, {}, 201);
  },

  async submitRequisition(req, res) {
    const updated = await procurementService.submitRequisition({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      version: req.validated.body.version,
      requestId: req.id,
    });
    return sendSuccess(res, updated);
  },

  async approveRequisition(req, res) {
    const updated = await procurementService.approveRequisition({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      version: req.validated.body.version,
      requestId: req.id,
    });
    return sendSuccess(res, updated);
  },

  async rejectRequisition(req, res) {
    const updated = await procurementService.rejectRequisition({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      version: req.validated.body.version,
      reason: req.validated.body.reason,
      requestId: req.id,
    });
    return sendSuccess(res, updated);
  },

  async convertToPo(req, res) {
    const po = await procurementService.convertToPo({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      version: req.validated.body.version,
      supplierId: req.validated.body.supplierId,
      expectedDeliveryDate: req.validated.body.expectedDeliveryDate,
      requestId: req.id,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
    return sendSuccess(res, po, {}, 201);
  },

  async listPurchaseOrders(req, res) {
    const result = await procurementService.listPurchaseOrders({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async getPurchaseOrder(req, res) {
    const po = await procurementService.getPurchaseOrder({
      orgId: req.user.orgId,
      id: req.validated.params.id,
    });
    return sendSuccess(res, po);
  },

  async receiveGoods(req, res) {
    const result = await procurementService.receiveGoods({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      data: req.validated.body,
      requestId: req.id,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
    return sendSuccess(res, result, {}, 201);
  },

  async closePurchaseOrder(req, res) {
    const updated = await procurementService.closePurchaseOrder({
      orgId: req.user.orgId,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      id: req.validated.params.id,
      version: req.validated.body.version,
      requestId: req.id,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
    return sendSuccess(res, updated);
  },
};
