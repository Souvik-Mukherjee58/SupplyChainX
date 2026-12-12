// @ts-check
import { AppError } from '../../utils/envelope.js';
import { fetchWithTimeout } from '../../utils/httpFetch.js';
import { observeMlPrediction } from '../../observability/metrics.js';
import { PredictionLog } from '../anomalies/model.js';
import { hashMlInputs } from '../../workflows/anomalyWorkflow.js';
import { forecastRepository } from './repository.js';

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

async function fetchLastCachedForecast({ orgId, product, history }) {
  const lastLog = await PredictionLog.findOne({
    orgId,
    modelName: 'demand_forecast',
    entityType: 'product',
    entityId: product._id.toString(),
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!lastLog?.output?.forecast) return null;
  return {
    product: buildProductSummary(product),
    historyDaysCount: history.length,
    stale: true,
    fallback: 'last_known_forecast',
    sku: product.sku,
    horizonDays: lastLog.output.horizonDays,
    granularity: lastLog.output.granularity || 'weekly',
    modelName: 'demand_forecast',
    modelVersion: lastLog.modelVersion,
    algorithm: lastLog.algorithm,
    isBaseline: Boolean(lastLog.output.isBaseline),
    metrics: lastLog.output.metrics || {},
    totalPredictedQty: lastLog.output.totalPredictedQty,
    forecast: lastLog.output.forecast,
    featureContributions: lastLog.featureContributions || [],
  };
}

async function callForecastEndpoint({
  config,
  fetchImpl,
  product,
  horizonDays,
  history,
  requestId,
}) {
  const startNs = process.hrtime.bigint();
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
      requestId,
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

  const mlResult = await response.json();
  observeMlPrediction({
    model: 'demand_forecast',
    version: mlResult.modelVersion || 'active',
    outcome: 'ok',
    durationSec,
  });
  return { mlResult };
}

async function logForecastPrediction({
  orgId,
  product,
  inputs,
  horizonDays,
  warehouseId,
  mlResult,
}) {
  return PredictionLog.create({
    orgId,
    modelName: /** @type {'demand_forecast'} */ ('demand_forecast'),
    modelVersion: mlResult.modelVersion || 'active',
    algorithm: mlResult.algorithm || 'xgboost',
    isSyntheticData: false,
    datasetLabel: 'uci_online_retail_ii',
    entityType: /** @type {'product'} */ ('product'),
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

async function resolveForecastFailure({ callOutcome, orgId, product, history }) {
  const cached = await fetchLastCachedForecast({ orgId, product, history });
  if (cached) return cached;
  if (callOutcome.networkError) {
    throw new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML forecasting service is unreachable');
  }
  throw new AppError(502, 'ML_SERVICE_ERROR', 'ML forecasting service returned an error');
}

export function createForecastService(config, fetchImpl = globalThis.fetch) {
  return {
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

      if (callOutcome.networkError || callOutcome.httpStatus) {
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
