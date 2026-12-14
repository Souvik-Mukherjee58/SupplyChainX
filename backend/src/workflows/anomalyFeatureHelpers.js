// Purpose: Builds anomaly-detection features from movement history and calls the ML anomaly endpoint.
// @ts-check
import crypto from 'node:crypto';
import { fetchWithTimeout } from '../utils/httpFetch.js';
import { observeMlPrediction } from '../observability/metrics.js';
import { inventoryRepository } from '../modules/inventory/repository.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/entities.js').FeatureContributionDto} FeatureContributionDto */

/**
 * @typedef {object} MovementAnomalyFeatures
 * @property {number} absQty
 * @property {number} qtyToAvgRatio
 * @property {number} qtyZVsProduct
 * @property {number} isNegativeAdjustment
 * @property {number} hourOfDay
 * @property {number} unitCostRatio
 */

/**
 * @typedef {object} MlAnomalyResponse
 * @property {boolean} isAnomaly
 * @property {number} anomalyScore
 * @property {'normal' | 'warning' | 'critical'} [severity]
 * @property {string} [algorithm]
 * @property {string} [modelVersion]
 * @property {boolean} [isSyntheticData]
 * @property {string} [datasetLabel]
 * @property {FeatureContributionDto[]} [featureContributions]
 */

/**
 * @typedef {object} MovementLike
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {string} type
 * @property {number} quantityDelta
 * @property {number | null} [unitCostPaise]
 * @property {Date} [createdAt]
 */

/**
 * @typedef {object} AnomalyProductLike
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {string} sku
 * @property {number} [reorderPoint]
 * @property {number} unitCostPaise
 */

/**
 * @param {object} inputs
 * @returns {string}
 */
export function hashMlInputs(inputs) {
  /** @type {Record<string, unknown>} */
  const sorted = {};
  for (const [k, v] of Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b))) {
    sorted[k] = v;
  }
  const canonical = JSON.stringify(sorted);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * @param {{
 *   orgId: IdLike,
 *   movement: MovementLike,
 *   product: AnomalyProductLike,
 *   session: MongoSession
 * }} params
 * @returns {Promise<MovementAnomalyFeatures>}
 */
export async function computeMovementFeatures({ orgId, movement, product, session }) {
  const absQty = Math.abs(movement.quantityDelta);
  const priorMovements = await inventoryRepository.findRecentMovementsByProduct(
    { orgId, productId: product._id, excludeMovementId: movement._id, limit: 50 },
    session
  );

  let meanQty = Math.max(10, (product.reorderPoint || 10) * 2);
  let stdQty = Math.max(4, meanQty * 0.25);

  if (priorMovements.length >= 3) {
    const vals = priorMovements.map((m) => Math.abs(m.quantityDelta));
    meanQty = Math.max(1, vals.reduce((a, b) => a + b, 0) / vals.length);
    const variance = vals.reduce((acc, v) => acc + (v - meanQty) ** 2, 0) / vals.length;
    stdQty = Math.max(2, Math.sqrt(variance));
  }

  return {
    absQty,
    qtyToAvgRatio: Number((absQty / meanQty).toFixed(4)),
    qtyZVsProduct: Number(((absQty - meanQty) / stdQty).toFixed(4)),
    isNegativeAdjustment: movement.type === 'adjustment' && movement.quantityDelta < 0 ? 1 : 0,
    hourOfDay: new Date(movement.createdAt || Date.now()).getUTCHours(),
    unitCostRatio:
      product.unitCostPaise > 0
        ? Number(
            ((movement.unitCostPaise ?? product.unitCostPaise) / product.unitCostPaise).toFixed(4)
          )
        : 1.0,
  };
}

/**
 * @param {Response} response
 * @returns {Promise<MlAnomalyResponse>}
 */
async function readMlAnomalyJson(response) {
  return response.json();
}

/**
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   features: MovementAnomalyFeatures,
 *   requestId: string | null
 * }} params
 */
async function fetchAnomalyResponse({ config, fetchImpl, features, requestId }) {
  if (!config?.ML_SERVICE_URL || !config?.ML_INTERNAL_TOKEN || typeof fetchImpl !== 'function') {
    throw new Error('ML_SERVICE_URL is required for Workflow C anomaly detection');
  }
  const startNs = process.hrtime.bigint();
  try {
    const resp = await fetchWithTimeout(
      fetchImpl,
      `${config.ML_SERVICE_URL}/predict/inventory-anomaly`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Token': config.ML_INTERNAL_TOKEN,
        },
        body: JSON.stringify(features),
        timeoutMs: config.ML_TIMEOUT_MS ?? 5000,
        requestId,
      }
    );
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    return { resp, durationSec };
  } catch (err) {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    observeMlPrediction({ model: 'inventory_anomaly', outcome: 'error', durationSec });
    throw err;
  }
}

/**
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   features: MovementAnomalyFeatures,
 *   requestId?: string | null
 * }} params
 * @returns {Promise<MlAnomalyResponse>}
 */
export async function callAnomalyMlService({ config, fetchImpl, features, requestId = null }) {
  const { resp, durationSec } = await fetchAnomalyResponse({
    config,
    fetchImpl,
    features,
    requestId,
  });
  if (!resp.ok) {
    observeMlPrediction({
      model: 'inventory_anomaly',
      outcome: `http_${resp.status}`,
      durationSec,
    });
    throw new Error(`ML inventory-anomaly endpoint failed with HTTP ${resp.status}`);
  }
  const mlResult = await readMlAnomalyJson(resp);
  observeMlPrediction({
    model: 'inventory_anomaly',
    version: mlResult.modelVersion || 'active',
    outcome: 'ok',
    durationSec,
  });
  return mlResult;
}
