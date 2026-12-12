import { sendSuccess } from '../../utils/envelope.js';
import { anomalyService } from './service.js';

export const anomalyController = {
  async list(req, res) {
    const result = await anomalyService.listAlerts({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  async getById(req, res) {
    const doc = await anomalyService.getAlertById({
      orgId: req.user.orgId,
      id: req.params.id,
    });
    return sendSuccess(res, doc);
  },

  async acknowledge(req, res) {
    const updated = await anomalyService.acknowledgeAlert({
      orgId: req.user.orgId,
      id: req.params.id,
      actorUserId: req.user.userId,
      actorRole: req.user.role,
      notes: req.validated.body.notes,
      requestId: req.id,
    });
    return sendSuccess(res, updated);
  },

  async listPredictions(req, res) {
    const result = await anomalyService.listPredictionLogs({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, result.items, result.meta);
  },
};
