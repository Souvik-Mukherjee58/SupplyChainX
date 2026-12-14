// Purpose: Reorder maths: supplier ranking, forecast-backed demand and suggested quantity, kept pure for testing.
// @ts-check
import { fetchWithTimeout } from '../utils/httpFetch.js';
import { observeMlPrediction } from '../observability/metrics.js';
import { forecastRepository } from '../modules/forecast/repository.js';
import { procurementRepository } from '../modules/procurement/repository.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */

/**
 * @typedef {object} SupplierCandidate
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {string} name
 * @property {boolean} [isActive]
 * @property {number} [totalDeliveries]
 * @property {number} [onTimeDeliveries]
 * @property {number} [leadTimeDays]
 */

/**
 * @typedef {SupplierCandidate & { onTimeRate: number }} RankedSupplier
 */

/**
 * @param {SupplierCandidate[]} suppliers
 * @returns {RankedSupplier[]}
 */
export function rankSuppliersByOnTimeRate(suppliers) {
  return [...suppliers]
    .filter((s) => s.isActive !== false)
    .map((s) => {
      const total = s.totalDeliveries ?? 0;
      const onTime = s.onTimeDeliveries ?? 0;
      return { ...s, onTimeRate: total > 0 ? onTime / total : 0 };
    })
    .sort((a, b) => {
      if (b.onTimeRate !== a.onTimeRate) return b.onTimeRate - a.onTimeRate;
      if ((b.totalDeliveries ?? 0) !== (a.totalDeliveries ?? 0)) {
        return (b.totalDeliveries ?? 0) - (a.totalDeliveries ?? 0);
      }
      return (a.leadTimeDays ?? 7) - (b.leadTimeDays ?? 7);
    });
}

/**
 * @param {{
 *   currentStock: number,
 *   forecastTotalQty: number,
 *   reorderPoint?: number | undefined,
 *   safetyStock?: number | undefined
 * }} params
 */
export function computeSuggestedReorderQty({
  currentStock,
  forecastTotalQty,
  reorderPoint,
  safetyStock,
}) {
  const safetyStockUsed = safetyStock ?? Math.max(1, Math.ceil((reorderPoint || 1) * 0.5));
  const forecastedDemand = Math.max(0, Math.ceil(forecastTotalQty || 0));
  const suggestedQty = Math.max(1, forecastedDemand + safetyStockUsed - currentStock);
  const explanation = `Suggested qty = max(1, ceil(forecastDemand(${forecastedDemand})) + safetyStock(${safetyStockUsed}) - currentStock(${currentStock})) = ${suggestedQty}`;
  return { suggestedQty, safetyStockUsed, forecastedDemand, explanation };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   warehouseId: IdLike,
 *   productId: IdLike,
 *   eventKey: string,
 *   session: MongoSession
 * }} params
 */
export async function findExistingAutoReorder({
  orgId,
  warehouseId,
  productId,
  eventKey,
  session,
}) {
  const existingOpen = await procurementRepository.findOpenAutoReorder(
    { orgId, warehouseId, productId },
    session
  );
  if (existingOpen) {
    return {
      deduplicated: true,
      reason: 'open_auto_reorder_exists',
      requisitionId: existingOpen._id.toString(),
      reqNumber: existingOpen.reqNumber,
    };
  }

  const sameKeyExisting = await procurementRepository.findRequisitionBySourceEventKey(
    { orgId, sourceEventKey: eventKey },
    session
  );
  if (sameKeyExisting) {
    return {
      deduplicated: true,
      reason: 'duplicate_event_key',
      requisitionId: sameKeyExisting._id.toString(),
    };
  }
  return null;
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
      /** @type {{ algorithm?: string, modelVersion?: string, totalPredictedQty?: number }} */ (
        await resp.json()
      );
    const algo = mlJson.algorithm ?? 'model';
    const ver = mlJson.modelVersion ?? 'active';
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

/**
 * @param {{
 *   bestSupplier: RankedSupplier | null,
 *   rankedCount: number,
 *   forecastSource: string,
 *   forecastModelInfo: string,
 *   horizonDays: number,
 *   calc: { explanation: string }
 * }} params
 * @returns {string}
 */
export function buildAutoReorderNotes({
  bestSupplier,
  rankedCount,
  forecastSource,
  forecastModelInfo,
  horizonDays,
  calc,
}) {
  const supplierText = bestSupplier
    ? `Selected supplier: ${bestSupplier.name} (${Math.round(bestSupplier.onTimeRate * 100)}% on-time, ${bestSupplier.leadTimeDays}d lead time, ranked #1 of ${rankedCount})`
    : 'No active supplier available; assign supplier before approval';
  return `Auto-reorder (${forecastSource}: ${forecastModelInfo}, horizon ${horizonDays}d). ${calc.explanation}. ${supplierText}.`;
}
