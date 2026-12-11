import { AppError } from '../../utils/envelope.js';
import { forecastRepository } from './repository.js';

export function createForecastService(config, fetchImpl = globalThis.fetch) {
  return {
    async predictDemand({ orgId, productId, warehouseId, horizonDays }) {
      const product = await forecastRepository.findProductByIdAndOrg(productId, orgId);
      if (!product) {
        throw new AppError(404, 'NOT_FOUND', 'Product not found');
      }

      const history = await forecastRepository.findDailyIssueHistory({
        orgId,
        productId,
        warehouseId,
      });

      let response;
      try {
        response = await fetchImpl(`${config.ML_SERVICE_URL}/forecast`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Internal-Token': config.ML_INTERNAL_TOKEN,
          },
          body: JSON.stringify({
            sku: product.sku,
            horizonDays,
            history,
          }),
        });
      } catch {
        throw new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML forecasting service is unreachable');
      }

      if (!response.ok) {
        throw new AppError(502, 'ML_SERVICE_ERROR', 'ML forecasting service returned an error');
      }

      const mlResult = await response.json();
      return {
        product: {
          _id: product._id,
          sku: product.sku,
          name: product.name,
          unit: product.unit,
          reorderPoint: product.reorderPoint,
          safetyStock: product.safetyStock,
        },
        historyDaysCount: history.length,
        ...mlResult,
      };
    },
  };
}
