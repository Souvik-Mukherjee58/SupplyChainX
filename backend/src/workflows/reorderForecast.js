// Purpose: Demand estimate for an auto-reorder: the ML point forecast and lead-time demand quantile when the service is ready, otherwise history-only estimates.
// @ts-check
import { postMl } from '../integrations/mlHttp.js';
import { mlForecastAnswerSchema } from '../integrations/mlContracts.js';
import { forecastRepository } from '../modules/forecast/repository.js';
import { REORDER_HISTORY_DAYS, historyLeadTimeDemand } from '../domain/reorderPolicy.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/**
 * What a reorder is planned with (H1): the target service level and the protection period it
 * covers, lead time plus review period.
 * @typedef {{ serviceLevel: number, reviewPeriodDays: number, leadTimeDays: number, leadTimeDefaulted: boolean, protectionDays: number, supplierId: string | null }} ReorderInputs
 */
/** @typedef {{ mean: number, quantile: number, method: string }} LeadTimeDemand */

/** The ML forecast horizon is capped at 60 days; the quantile covers the whole period. */
const ML_MAX_HORIZON_DAYS = 60;

/**
 * The ML service's lead-time demand quantile, if it sent a usable one (older versions do not).
 * @param {unknown} value
 * @returns {LeadTimeDemand | null}
 */
function readLeadTimeDemand(value) {
  const v = /** @type {{ mean?: unknown, quantile?: unknown, method?: unknown } | null} */ (value);
  if (!v || typeof v.quantile !== 'number' || typeof v.mean !== 'number') return null;
  if (!Number.isFinite(v.quantile) || v.quantile < 0) return null;
  return { mean: v.mean, quantile: v.quantile, method: String(v.method ?? 'ml') };
}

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
 * @param {{ algorithm?: string | undefined, modelVersion?: string | undefined, method?: string | undefined }} mlJson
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
 *   inputs: ReorderInputs,
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   requestId?: string | null
 * }} params
 */
async function tryMlForecast({ product, history, inputs, config, fetchImpl, requestId = null }) {
  if (!isMlReady(config, fetchImpl)) return null;
  // One deadline, contract-checked, metrics recorded (H4); any failure falls back to history.
  const result = await postMl({
    config,
    fetchImpl,
    path: '/forecast',
    payload: {
      sku: product.sku,
      horizonDays: Math.min(ML_MAX_HORIZON_DAYS, inputs.protectionDays),
      history,
      serviceLevel: inputs.serviceLevel,
      protectionDays: inputs.protectionDays,
      asOf: new Date().toISOString().slice(0, 10),
    },
    model: 'demand_forecast',
    schema: mlForecastAnswerSchema,
    requestId,
  });
  if (result.outcome !== 'ok') return null;
  const mlJson = result.data;
  // No forecast was made; its zero total is not a prediction of zero demand.
  if (mlJson.status === 'insufficient_history') return null;
  const { producedBy: algo, ver } = describeForecast(mlJson);
  return {
    forecastTotalQty: Number(mlJson.totalPredictedQty || 0),
    forecastSource: 'ml_forecast',
    forecastModelInfo: `${algo}@${ver}`,
    leadTimeDemand: readLeadTimeDemand(mlJson.leadTimeDemand),
  };
}

/**
 * The point forecast and the lead-time demand quantile for a reorder. The quantile comes from the
 * ML service when it sends one; otherwise (ML unavailable, too little history for ML, or an ML
 * version without quantiles) it is the history-only rule, and the record names that method.
 * @param {{
 *   orgId: IdLike,
 *   product: { _id: import('mongoose').Types.ObjectId, sku: string, reorderPoint?: number, safetyStock?: number },
 *   warehouseId: IdLike,
 *   inputs: ReorderInputs,
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   requestId?: string | null
 * }} params
 */
export async function resolveForecastDemand({
  orgId,
  product,
  warehouseId,
  inputs,
  config,
  fetchImpl,
  requestId = null,
}) {
  const history = await forecastRepository.findDailyIssueHistory({
    orgId,
    productId: product._id,
    warehouseId,
    days: REORDER_HISTORY_DAYS,
  });
  const mlForecast = await tryMlForecast({
    product,
    history,
    inputs,
    config,
    fetchImpl,
    requestId,
  });
  const fallbackDailyRate = Math.max(1, (product.reorderPoint || 5) / 7);
  const leadTimeDemand =
    mlForecast?.leadTimeDemand ??
    historyLeadTimeDemand({
      daily: history,
      protectionDays: inputs.protectionDays,
      serviceLevel: inputs.serviceLevel,
      fallbackDailyRate,
      safetyStock: product.safetyStock ?? 0,
    });
  if (mlForecast) return { ...mlForecast, leadTimeDemand };

  const totalHistoryQty = history.reduce((acc, row) => acc + (row.quantity || 0), 0);
  const activeDays = Math.max(1, history.length);
  const avgDaily = history.length > 0 ? totalHistoryQty / activeDays : fallbackDailyRate;
  return {
    forecastTotalQty: avgDaily * inputs.protectionDays,
    forecastSource: 'historical_fallback',
    forecastModelInfo: 'historical-average',
    leadTimeDemand,
  };
}
