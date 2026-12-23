// Purpose: Builds anomaly-detection features from movement history and calls the ML anomaly endpoint.
// @ts-check
import crypto from 'node:crypto';
import { anomalyFeatures } from '../integrations/mlFeatureMath.js';
import { DependencyError, isOutageStatus } from '../utils/errors.js';
import { fetchWithTimeout } from '../utils/httpFetch.js';
import { observeMlPrediction } from '../observability/metrics.js';
import { inventoryRepository } from '../modules/inventory/repository.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/entities.js').FeatureContributionDto} FeatureContributionDto */

/** @typedef {import('../integrations/mlFeatureMath.js').MovementAnomalyFeatures} MovementAnomalyFeatures */

/** @typedef {import('../integrations/mlContracts.js').MlAnomalyResponse} MlAnomalyResponse */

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
 *   session: MongoSession | null
 * }} params
 * @returns {Promise<MovementAnomalyFeatures>}
 */
export async function computeMovementFeatures({ orgId, movement, product, session }) {
  const priorMovements = await inventoryRepository.findRecentMovementsByProduct(
    { orgId, productId: product._id, excludeMovementId: movement._id, limit: 50 },
    session
  );

  return anomalyFeatures({
    movementType: movement.type,
    quantityDelta: movement.quantityDelta,
    unitCostPaise: movement.unitCostPaise,
    createdAtMs: new Date(movement.createdAt || Date.now()).getTime(),
    productUnitCostPaise: product.unitCostPaise,
    reorderPoint: product.reorderPoint,
    priorQuantityDeltas: priorMovements.map((m) => m.quantityDelta),
  });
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
    // Connection refused, DNS failure or timeout: the service is down, retry later (F8).
    const msg = err instanceof Error ? err.message : String(err);
    throw new DependencyError('ml', `ML inventory-anomaly endpoint unreachable: ${msg}`, {
      retryable: true,
      cause: err,
    });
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
    throw new DependencyError(
      'ml',
      `ML inventory-anomaly endpoint failed with HTTP ${resp.status}`,
      // 5xx/429/408: an outage, retried with backoff. Other 4xx: the request is wrong, fail fast.
      { retryable: isOutageStatus(resp.status) }
    );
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
