// Purpose: Builds anomaly-detection features from movement history and calls the ML anomaly endpoint.
// @ts-check
import crypto from 'node:crypto';
import { anomalyFeatures } from '../integrations/mlFeatureMath.js';
import { DependencyError, isOutageStatus } from '../utils/errors.js';
import { postMl } from '../integrations/mlHttp.js';
import { mlAnomalyAnswerSchema } from '../integrations/mlContracts.js';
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
    {
      orgId,
      productId: product._id,
      excludeMovementId: movement._id,
      before: movement.createdAt ? new Date(movement.createdAt) : undefined,
      limit: 50,
    },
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
 * The DependencyError for a failed anomaly call: retryable unless ML rejected the request (4xx).
 * @param {Exclude<import('../integrations/mlHttp.js').MlCallResult<unknown>, { outcome: 'ok' }>} result
 */
function anomalyCallError(result) {
  if (result.outcome === 'unreachable') {
    const msg = result.error instanceof Error ? result.error.message : String(result.error);
    return new DependencyError('ml', `ML inventory-anomaly endpoint unreachable: ${msg}`, {
      retryable: true,
      cause: result.error,
    });
  }
  if (result.outcome === 'bad_response') {
    return new DependencyError('ml', `ML inventory-anomaly answer was invalid (${result.reason})`, {
      retryable: true,
      cause: result.error,
    });
  }
  return new DependencyError(
    'ml',
    `ML inventory-anomaly endpoint failed with HTTP ${result.status}`,
    {
      retryable: isOutageStatus(result.status),
    }
  );
}

/**
 * The anomaly verdict for one movement, under one deadline and checked against the contract.
 * Every failure is a DependencyError for the retry policy (F8, H4): unreachable, timed out, a
 * dropped or invalid answer, or a 5xx/429/408 is retried with backoff; another 4xx means the
 * request itself is wrong and fails fast.
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   features: MovementAnomalyFeatures,
 *   requestId?: string | null
 * }} params
 * @returns {Promise<MlAnomalyResponse>}
 */
export async function callAnomalyMlService({ config, fetchImpl, features, requestId = null }) {
  if (!config?.ML_SERVICE_URL || !config?.ML_INTERNAL_TOKEN || typeof fetchImpl !== 'function') {
    throw new Error('ML_SERVICE_URL is required for Workflow C anomaly detection');
  }
  const result = await postMl({
    config,
    fetchImpl,
    path: '/predict/inventory-anomaly',
    payload: features,
    model: 'inventory_anomaly',
    schema: mlAnomalyAnswerSchema,
    requestId,
  });
  if (result.outcome === 'ok') return /** @type {MlAnomalyResponse} */ (result.data);
  throw anomalyCallError(result);
}
