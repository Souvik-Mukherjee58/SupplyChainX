// Purpose: HTTP adapter for dashboard: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/envelope.js';
import { dashboardSummaryQuerySchema } from './schema.js';
import { dashboardService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const dashboardController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async summary(req, res) {
    const query = getValidated(req, 'query', dashboardSummaryQuerySchema);
    const data = await dashboardService.getSummary({
      orgId: req.user?.orgId ?? '',
      months: query.months,
      redisClient: req.app?.locals?.redisClient || null,
    });
    return sendSuccess(res, data);
  },
};
