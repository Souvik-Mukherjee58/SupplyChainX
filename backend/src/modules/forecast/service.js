// Purpose: Business rules for forecast; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { isOutageStatus } from '../../utils/errors.js';
import { AppError } from '../../utils/envelope.js';
import { anomalyRepository } from '../anomalies/repository.js';
import { hashMlInputs } from '../../workflows/anomalyWorkflow.js';
import { forecastRepository } from './repository.js';
import { callForecastEndpoint } from './mlForecastClient.js';

/** One logged forecast per identical request and day (F28). */
const LOG_DEDUP_WINDOW_MS = 86400 * 1000;

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/entities.js').FeatureContributionDto} FeatureContributionDto */
/** @typedef {import('../../types/requests.js').DemandForecastInput} DemandForecastInput */

/**
 * @typedef {object} ForecastProductDoc
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {string} sku
 * @property {string} name
 * @property {string} [unit]
 * @property {number} [reorderPoint]
 * @property {number} [safetyStock]
 */

/** @typedef {import('../../integrations/mlContracts.js').MlForecastResponse} MlForecastPayload */

/** @param {ForecastProductDoc} product */
function buildProductSummary(product) {
  return {
    _id: product._id,
    sku: product.sku,
    name: product.name,
    unit: product.unit,
    reorderPoint: product.reorderPoint,
    safetyStock: product.safetyStock,
  };
}

/**
 * The history status of a forecast (audit-3 L2), for the log and for the fallback served from it.
 * @param {{ status?: string | undefined, historyWeeks?: number | undefined }} source
 */
function historyStatus({ status, historyWeeks }) {
  return {
    ...(status ? { status } : {}),
    ...(historyWeeks === undefined ? {} : { historyWeeks }),
  };
}

/**
 * @param {{ orgId: IdLike, product: ForecastProductDoc, history: Array<{ date: string, quantity: number }>, warehouseId: string | undefined, horizonDays: number }} params
 */
async function fetchLastCachedForecast({ orgId, product, history, warehouseId, horizonDays }) {
  // F18: only a forecast made for the same request stands in for it.
  const lastLog = await anomalyRepository.findLatestPredictionLog({
    orgId,
    modelName: 'demand_forecast',
    entityType: 'product',
    entityId: product._id.toString(),
    // G5: and one that made a forecast (an older declined log has no points).
    output: { warehouseId: warehouseId || null, horizonDays, 'forecast.0': { $exists: true } },
  });

  const out =
    /** @type {{ forecast?: unknown[], horizonDays?: number, granularity?: string, isBaseline?: boolean, metrics?: Record<string, number>, totalPredictedQty?: number, status?: string, historyWeeks?: number } | null | undefined} */ (
      lastLog?.output
    );
  if (!lastLog || !out?.forecast) return null;
  return {
    product: buildProductSummary(product),
    historyDaysCount: history.length,
    stale: true,
    fallback: 'last_known_forecast',
    sku: product.sku,
    horizonDays: out.horizonDays,
    granularity: out.granularity || 'weekly',
    modelName: 'demand_forecast',
    modelVersion: lastLog.modelVersion,
    algorithm: lastLog.algorithm,
    isBaseline: Boolean(out.isBaseline),
    metrics: out.metrics || {},
    totalPredictedQty: out.totalPredictedQty,
    forecast: out.forecast,
    featureContributions: lastLog.featureContributions || [],
    // audit-3 L2: the history status it was made with (logs from before this change have none).
    ...historyStatus(out),
  };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   product: ForecastProductDoc,
 *   inputs: Record<string, unknown>,
 *   horizonDays: number,
 *   warehouseId: string | undefined,
 *   mlResult: MlForecastPayload
 * }} params
 */
async function logForecastPrediction({
  orgId,
  product,
  inputs,
  horizonDays,
  warehouseId,
  mlResult,
}) {
  const inputsHash = hashMlInputs(inputs);
  // F28: the same request (same inputs) logged within a day is not logged again, so repeated
  // interactive forecasts do not grow the log; accuracy scoring needs only one of them.
  const since = new Date(Date.now() - LOG_DEDUP_WINDOW_MS);
  if (await anomalyRepository.hasRecentPredictionLog({ orgId, inputsHash, since })) return null;
  return anomalyRepository.createPredictionLog({
    orgId,
    modelName: 'demand_forecast',
    modelVersion: mlResult.modelVersion || 'active',
    algorithm: mlResult.algorithm || 'xgboost',
    isSyntheticData: false,
    datasetLabel: 'uci_online_retail_ii',
    entityType: 'product',
    entityId: product._id.toString(),
    inputsHash,
    inputs,
    output: {
      totalPredictedQty: mlResult.totalPredictedQty,
      horizonDays,
      granularity: mlResult.granularity || 'weekly',
      isBaseline: Boolean(mlResult.isBaseline),
      metrics: mlResult.metrics || {},
      forecast: mlResult.forecast || [],
      ...historyStatus(mlResult),
      targetEndDate: new Date(Date.now() + horizonDays * 86400 * 1000),
      warehouseId: warehouseId || null,
    },
    featureContributions: mlResult.featureContributions || [],
  });
}

/**
 * @param {{
 *   callOutcome: { networkError?: unknown, httpStatus?: number, badResponse?: string },
 *   request: Parameters<typeof fetchLastCachedForecast>[0]
 * }} params
 */
async function resolveForecastFailure({ callOutcome, request }) {
  // F18: a cached forecast covers an outage only; an ML 4xx means the request was rejected.
  const outage =
    Boolean(callOutcome.networkError || callOutcome.badResponse) ||
    (callOutcome.httpStatus !== undefined && isOutageStatus(callOutcome.httpStatus));
  const cached = outage ? await fetchLastCachedForecast(request) : null;
  if (cached) return cached;
  if (callOutcome.networkError) {
    throw new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML forecasting service is unreachable');
  }
  if (callOutcome.badResponse) {
    // H4: a malformed or contract-breaking answer is the ML service's failure, not the caller's.
    throw new AppError(
      502,
      'ML_SERVICE_ERROR',
      'ML forecasting service returned an invalid response',
      { reason: callOutcome.badResponse }
    );
  }
  throw new AppError(502, 'ML_SERVICE_ERROR', 'ML forecasting service returned an error');
}

/**
 * @param {AppConfig} config
 * @param {FetchFn} [fetchImpl]
 */
export function createForecastService(config, fetchImpl = globalThis.fetch) {
  return {
    /**
     * @param {DemandForecastInput & { orgId: IdLike, requestId?: string | null | undefined }} params
     */
    async predictDemand({ orgId, productId, warehouseId, horizonDays, requestId = null }) {
      const product = await forecastRepository.findProductByIdAndOrg(productId, orgId);
      if (!product) {
        throw new AppError(404, 'NOT_FOUND', 'Product not found');
      }

      const history = await forecastRepository.findDailyIssueHistory({
        orgId,
        productId,
        warehouseId,
      });

      const inputs = {
        sku: product.sku,
        horizonDays,
        historyPoints: history.length,
        warehouseId: warehouseId || 'all',
      };

      const callOutcome = await callForecastEndpoint({
        config,
        fetchImpl,
        product,
        horizonDays,
        history,
        requestId,
      });

      if (!callOutcome.mlResult) {
        return resolveForecastFailure({
          callOutcome,
          request: { orgId, product, history, warehouseId, horizonDays },
        });
      }

      const { mlResult } = callOutcome;
      // G5: a declined forecast (insufficient history) predicts nothing, so it is not logged.
      if (mlResult.status !== 'insufficient_history') {
        await logForecastPrediction({ orgId, product, inputs, horizonDays, warehouseId, mlResult });
      }

      return {
        product: buildProductSummary(product),
        historyDaysCount: history.length,
        ...mlResult,
      };
    },
  };
}
