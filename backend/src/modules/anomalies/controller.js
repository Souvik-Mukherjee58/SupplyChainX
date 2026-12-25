// Purpose: HTTP adapter for anomalies: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import {
  acknowledgeAnomalySchema,
  listAnomaliesQuerySchema,
  listPredictionsQuerySchema,
} from './schema.js';
import { anomalyService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/**
 * The actor, the alert and the optional notes of an acknowledge or resolve request.
 * @param {AuthenticatedRequest} req
 */
function transitionParams(req) {
  const body = getValidated(req, 'body', acknowledgeAnomalySchema);
  return {
    orgId: req.user?.orgId ?? '',
    id: String(req.params['id'] ?? ''),
    actorUserId: req.user?.userId ?? '',
    actorRole: req.user?.role ?? 'analyst',
    notes: body.notes,
    requestId: getRequestId(req),
  };
}

export const anomalyController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async list(req, res) {
    const query = getValidated(req, 'query', listAnomaliesQuerySchema);
    const result = await anomalyService.listAlerts({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async getById(req, res) {
    const doc = await anomalyService.getAlertById({
      orgId: req.user?.orgId ?? '',
      id: String(req.params['id'] ?? ''),
    });
    return sendSuccess(res, doc);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async acknowledge(req, res) {
    return sendSuccess(res, await anomalyService.acknowledgeAlert(transitionParams(req)));
  },

  /**
   * F20: resolve an alert.
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async resolve(req, res) {
    return sendSuccess(res, await anomalyService.resolveAlert(transitionParams(req)));
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async listPredictions(req, res) {
    const query = getValidated(req, 'query', listPredictionsQuerySchema);
    const result = await anomalyService.listPredictionLogs({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },
};
