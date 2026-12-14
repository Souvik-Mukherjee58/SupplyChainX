// Purpose: HTTP adapter for forecast: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import { demandForecastSchema } from './schema.js';
import { createForecastService } from './service.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/**
 * @param {AppConfig} config
 * @param {{ fetchImpl?: FetchFn | undefined }} [deps]
 */
export function createForecastController(config, { fetchImpl } = {}) {
  const forecastService = createForecastService(config, fetchImpl);

  return {
    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async predictDemand(req, res) {
      const body = getValidated(req, 'body', demandForecastSchema);
      const data = await forecastService.predictDemand({
        orgId: req.user?.orgId ?? '',
        requestId: getRequestId(req),
        ...body,
      });
      return sendSuccess(res, data);
    },
  };
}
