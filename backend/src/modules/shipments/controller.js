import { sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import { shipmentService } from './service.js';

export function createShipmentController(config, { fetchImpl = globalThis.fetch } = {}) {
  return {
    async list(req, res) {
      const result = await shipmentService.list({
        orgId: req.user.orgId,
        ...req.validated.query,
      });
      return sendSuccess(res, result.items, result.meta);
    },

    async getById(req, res) {
      const doc = await shipmentService.getById({
        orgId: req.user.orgId,
        id: req.params.id,
      });
      return sendSuccess(res, doc);
    },

    async create(req, res) {
      const created = await shipmentService.create({
        orgId: req.user.orgId,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        data: req.validated.body,
        requestId: req.id,
        io: req.app?.locals?.io || null,
      });
      return sendSuccess(res, created, {}, 201);
    },

    async track(req, res) {
      const updated = await shipmentService.syncTracking({
        orgId: req.user.orgId,
        id: req.params.id,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        data: req.validated.body,
        requestId: req.id,
        io: req.app?.locals?.io || null,
      });
      await invalidateDashboardCache(req.app?.locals?.redisClient, req.user.orgId);
      return sendSuccess(res, updated);
    },

    async predictDelay(req, res) {
      const prediction = await shipmentService.predictDeliveryDelay({
        orgId: req.user.orgId,
        id: req.params.id,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        requestId: req.id,
        config,
        fetchImpl,
        io: req.app?.locals?.io || null,
        weatherRiskScore: req.validated.body.weatherRiskScore,
        isPeakSeason: req.validated.body.isPeakSeason ?? null,
      });
      return sendSuccess(res, prediction);
    },

    async update(req, res) {
      const updated = await shipmentService.update({
        orgId: req.user.orgId,
        id: req.validated.params.id,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        data: req.validated.body,
        requestId: req.id,
      });
      return sendSuccess(res, updated);
    },

    async remove(req, res) {
      const result = await shipmentService.remove({
        orgId: req.user.orgId,
        id: req.validated.params.id,
        actorUserId: req.user.userId,
        actorRole: req.user.role,
        requestId: req.id,
      });
      return sendSuccess(res, result);
    },
  };
}
