// Purpose: Business rules for forecast; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { fetchWithTimeout } from '../../utils/httpFetch.js';
import { observeMlPrediction } from '../../observability/metrics.js';
import { anomalyRepository } from '../anomalies/repository.js';
import { hashMlInputs } from '../../workflows/anomalyWorkflow.js';
import { forecastRepository } from './repository.js';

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

/**
 * @typedef {object} MlForecastPayload
 * @property {string} [modelVersion]
 * @property {string} [algorithm]
 * @property {string} [granularity]
 * @property {boolean} [isBaseline]
 * @property {Record<string, number>} [metrics]
 * @property {number} totalPredictedQty
 * @property {Array<Record<string, unknown>>} [forecast]
 * @property {FeatureContributionDto[]} [featureContributions]
 */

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
 * @param {{ orgId: IdLike, product: ForecastProductDoc, history: Array<{ date: string, quantity: number }> }} params
 */
async function fetchLastCachedForecast({ orgId, product, history }) {
  const lastLog = await anomalyRepository.findLatestPredictionLog({
    orgId,
    modelName: 'demand_forecast',
    entityType: 'product',
    entityId: product._id.toString(),
  });

  const out =
    /** @type {{ forecast?: unknown[], horizonDays?: number, granularity?: string, isBaseline?: boolean, metrics?: Record<string, number>, totalPredictedQty?: number } | null | undefined} */ (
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
  };
}

/**
 * @param {Response} response
 * @returns {Promise<MlForecastPayload>}
 */
async function readMlForecastJson(response) {
  return response.json();
}

/**
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   product: ForecastProductDoc,
 *   horizonDays: number,
 *   history: Array<{ date: string, quantity: number }>,
 *   requestId: string | null | undefined
 * }} params
 * @returns {Promise<{ networkError?: unknown, httpStatus?: number, mlResult?: MlForecastPayload }>}
 */
async function callForecastEndpoint({
  config,
  fetchImpl,
  product,
  horizonDays,
  history,
  requestId,
}) {
  const startNs = process.hrtime.bigint();
  /** @type {Response} */
  let response;
  try {
    response = await fetchWithTimeout(fetchImpl, `${config.ML_SERVICE_URL}/forecast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': config.ML_INTERNAL_TOKEN,
      },
      body: JSON.stringify({ sku: product.sku, horizonDays, history }),
      timeoutMs: config.ML_TIMEOUT_MS || 5000,
      requestId: requestId ?? null,
    });
  } catch (err) {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    observeMlPrediction({ model: 'demand_forecast', outcome: 'error', durationSec });
    return { networkError: err };
  }

  const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
  if (!response.ok) {
    observeMlPrediction({
      model: 'demand_forecast',
      outcome: `http_${response.status}`,
      durationSec,
    });
    return { httpStatus: response.status };
  }

  const mlResult = await readMlForecastJson(response);
  observeMlPrediction({
    model: 'demand_forecast',
    version: mlResult.modelVersion || 'active',
    outcome: 'ok',
    durationSec,
  });
  return { mlResult };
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
  return anomalyRepository.createPredictionLog({
    orgId,
    modelName: 'demand_forecast',
    modelVersion: mlResult.modelVersion || 'active',
    algorithm: mlResult.algorithm || 'xgboost',
    isSyntheticData: false,
    datasetLabel: 'uci_online_retail_ii',
    entityType: 'product',
    entityId: product._id.toString(),
    inputsHash: hashMlInputs(inputs),
    inputs,
    output: {
      totalPredictedQty: mlResult.totalPredictedQty,
      horizonDays,
      granularity: mlResult.granularity || 'weekly',
      isBaseline: Boolean(mlResult.isBaseline),
      metrics: mlResult.metrics || {},
      forecast: mlResult.forecast || [],
      targetEndDate: new Date(Date.now() + horizonDays * 86400 * 1000),
      warehouseId: warehouseId || null,
    },
    featureContributions: mlResult.featureContributions || [],
  });
}

/**
 * @param {{
 *   callOutcome: { networkError?: unknown, httpStatus?: number },
 *   orgId: IdLike,
 *   product: ForecastProductDoc,
 *   history: Array<{ date: string, quantity: number }>
 * }} params
 */
async function resolveForecastFailure({ callOutcome, orgId, product, history }) {
  const cached = await fetchLastCachedForecast({ orgId, product, history });
  if (cached) return cached;
  if (callOutcome.networkError) {
    throw new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML forecasting service is unreachable');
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

      if (callOutcome.networkError || callOutcome.httpStatus || !callOutcome.mlResult) {
        return resolveForecastFailure({ callOutcome, orgId, product, history });
      }

      const { mlResult } = callOutcome;
      await logForecastPrediction({ orgId, product, inputs, horizonDays, warehouseId, mlResult });

      return {
        product: buildProductSummary(product),
        historyDaysCount: history.length,
        ...mlResult,
      };
    },
  };
}
