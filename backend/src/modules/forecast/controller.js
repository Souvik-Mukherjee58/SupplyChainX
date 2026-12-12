import { sendSuccess } from '../../utils/envelope.js';
import { createForecastService } from './service.js';

export function createForecastController(config, { fetchImpl } = {}) {
  const forecastService = createForecastService(config, fetchImpl);

  return {
    async predictDemand(req, res) {
      const data = await forecastService.predictDemand({
        orgId: req.user.orgId,
        requestId: req.id,
        ...req.validated.body,
      });
      return sendSuccess(res, data);
    },
  };
}
