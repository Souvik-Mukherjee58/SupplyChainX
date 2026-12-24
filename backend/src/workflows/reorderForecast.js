// Purpose: Demand estimate for an auto-reorder: try the ML forecast when the service is ready, otherwise fall back to history.
// @ts-check
import { fetchWithTimeout } from '../utils/httpFetch.js';
import { observeMlPrediction } from '../observability/metrics.js';
import { forecastRepository } from '../modules/forecast/repository.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */

/**
 * @param {AppConfig | undefined} config
 * @param {FetchFn | undefined} fetchImpl
 */
function isMlReady(config, fetchImpl) {
  return Boolean(
    config?.ML_SERVICE_URL && config?.ML_INTERNAL_TOKEN && typeof fetchImpl === 'function'
  );
}

/**
 * What produced an ML forecast (G1): the per-stratum policy may answer with a baseline instead
 * of the model, and the draft records that method, not only the model's algorithm.
 * @param {{ algorithm?: string, modelVersion?: string, method?: string }} mlJson
 */
function describeForecast(mlJson) {
  const method = mlJson.method ?? 'model';
  return {
    producedBy: method === 'model' ? (mlJson.algorithm ?? 'model') : method,
    ver: mlJson.modelVersion ?? 'active',
  };
}

/**
 * @param {{
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number },
 *   history: Array<{ date: string, quantity: number }>,
 *   horizonDays: number,
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   requestId?: string | null
 * }} params
 */
async function tryMlForecast({
  product,
  history,
  horizonDays,
  config,
  fetchImpl,
  requestId = null,
}) {
  if (!isMlReady(config, fetchImpl)) return null;
  const startNs = process.hrtime.bigint();
  try {
    const resp = await fetchWithTimeout(fetchImpl, `${config.ML_SERVICE_URL}/forecast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': config.ML_INTERNAL_TOKEN,
      },
      body: JSON.stringify({ sku: product.sku, horizonDays, history }),
      timeoutMs: config.ML_TIMEOUT_MS || 5000,
      requestId,
    });
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    if (!resp.ok) {
      observeMlPrediction({
        model: 'demand_forecast',
        outcome: `http_${resp.status}`,
        durationSec,
      });
      return null;
    }
    const mlJson =
      /** @type {{ algorithm?: string, modelVersion?: string, totalPredictedQty?: number, status?: string, method?: string, stratum?: string }} */ (
        await resp.json()
      );
    const { producedBy: algo, ver } = describeForecast(mlJson);
    if (mlJson.status === 'insufficient_history') {
      // No forecast was made; its zero total is not a prediction of zero demand.
      observeMlPrediction({
        model: 'demand_forecast',
        version: ver,
        outcome: 'insufficient_history',
        durationSec,
      });
      return null;
    }
    observeMlPrediction({ model: 'demand_forecast', version: ver, outcome: 'ok', durationSec });
    return {
      forecastTotalQty: Number(mlJson.totalPredictedQty || 0),
      forecastSource: 'ml_forecast',
      forecastModelInfo: `${algo}@${ver}`,
    };
  } catch {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    observeMlPrediction({ model: 'demand_forecast', outcome: 'error', durationSec });
    return null;
  }
}

/**
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number },
 *   warehouseId: IdLike,
 *   horizonDays: number,
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   requestId?: string | null
 * }} params
 */
export async function resolveForecastDemand({
  orgId,
  product,
  warehouseId,
  horizonDays,
  config,
  fetchImpl,
  requestId = null,
}) {
  const history = await forecastRepository.findDailyIssueHistory({
    orgId,
    productId: product._id,
    warehouseId,
  });

  const mlForecast = await tryMlForecast({
    product,
    history,
    horizonDays,
    config,
    fetchImpl,
    requestId,
  });
  if (mlForecast) return mlForecast;

  const totalHistoryQty = history.reduce((acc, row) => acc + (row.quantity || 0), 0);
  const activeDays = Math.max(1, history.length);
  const fallbackRate = Math.max(1, (product.reorderPoint || 5) / 7);
  const avgDaily = history.length > 0 ? totalHistoryQty / activeDays : fallbackRate;
  return {
    forecastTotalQty: avgDaily * horizonDays,
    forecastSource: 'historical_fallback',
    forecastModelInfo: 'historical-average',
  };
}
