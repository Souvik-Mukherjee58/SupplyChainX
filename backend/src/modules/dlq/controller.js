import { sendSuccess } from '../../utils/envelope.js';
import { createDlqService } from './service.js';

export function createDlqController(config, { fetchImpl = globalThis.fetch } = {}) {
  const service = createDlqService(config, { fetchImpl });
  return {
    async list(req, res) {
      const result = await service.list({ orgId: req.user.orgId, ...req.validated.query });
      return sendSuccess(res, result.items, result.meta);
    },

    async getById(req, res) {
      const doc = await service.getById({ orgId: req.user.orgId, id: req.validated.params.id });
      return sendSuccess(res, doc);
    },

    async replay(req, res) {
      const result = await service.replay({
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
