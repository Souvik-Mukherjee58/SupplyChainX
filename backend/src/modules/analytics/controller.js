// Purpose: HTTP adapter for analytics: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { Readable } from 'node:stream';
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { analyticsFilterQuerySchema } from './schema.js';
import { analyticsService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const analyticsController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async overview(req, res) {
    const query = getValidated(req, 'query', analyticsFilterQuerySchema);
    const data = await analyticsService.getOverview({
      orgId: getActorContext(req).orgId,
      ...query,
    });
    return sendSuccess(res, data);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async exportCsv(req, res) {
    const query = getValidated(req, 'query', analyticsFilterQuerySchema);
    const csv = await analyticsService.exportCsv({
      orgId: getActorContext(req).orgId,
      ...query,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="supplychainx-analytics.csv"');
    res.status(200);
    const lines = csv
      .split('\n')
      .filter(Boolean)
      .map((line) => `${line}\n`);
    return Readable.from(lines).pipe(res);
  },
};
