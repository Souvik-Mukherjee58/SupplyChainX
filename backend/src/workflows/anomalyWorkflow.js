// Purpose: Anomaly-check workflow: score a movement, persist the anomaly and notify, idempotently per event.
// @ts-check
import { anomalyRepository } from '../modules/anomalies/repository.js';
import { inventoryRepository } from '../modules/inventory/repository.js';
import { productRepository } from '../modules/products/repository.js';
import {
  callAnomalyMlService,
  computeMovementFeatures,
  hashMlInputs,
} from './anomalyFeatureHelpers.js';
import {
  buildAnomalyPredictionLogDoc,
  createAnomalyAlertRecord,
  recordAnomalyAuditAndNotification,
} from './anomalyPersistence.js';

export { hashMlInputs };

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/entities.js').FeatureContributionDto} FeatureContributionDto */
/** @typedef {import('../types/events.js').AnomalyCheckEventPayload} AnomalyCheckEventPayload */
/** @typedef {import('./anomalyFeatureHelpers.js').MovementAnomalyFeatures} MovementAnomalyFeatures */
/** @typedef {import('./anomalyFeatureHelpers.js').MlAnomalyResponse} MlAnomalyResponse */
/** @typedef {import('./anomalyFeatureHelpers.js').MovementLike} MovementLike */
/** @typedef {import('./anomalyFeatureHelpers.js').AnomalyProductLike} AnomalyProductLike */

/**
 * @param {{
 *   orgId: IdLike,
 *   movementId: string | undefined,
 *   productId: string | undefined,
 *   warehouseId: string | undefined,
 *   session: MongoSession
 * }} params
 */
async function loadAnomalyCheckContext({ orgId, movementId, productId, warehouseId, session }) {
  if (!movementId || !productId || !warehouseId) {
    return { skipResult: { skipped: true, reason: 'movement_or_product_not_found' } };
  }

  const existingAlert = await anomalyRepository.findAlertByMovement({ orgId, movementId }, session);
  if (existingAlert) {
    return {
      skipResult: { deduplicated: true, isAnomaly: true, alertId: existingAlert._id.toString() },
    };
  }

  const movement = await inventoryRepository.findMovementByIdAndOrg(movementId, orgId, session);
  const product = await productRepository.findByIdAndOrg(productId, orgId, session);
  if (!movement || !product) {
    return { skipResult: { skipped: true, reason: 'movement_or_product_not_found' } };
  }
  return { movement, product, warehouseId };
}

/**
 * @param {{
 *   payload: AnomalyCheckEventPayload,
 *   config: AppConfig,
 *   fetchImpl?: FetchFn,
 *   requestId?: string | null,
 *   session: MongoSession
 * }} params
 */
export async function processAnomalyCheck({
  payload,
  config,
  fetchImpl = globalThis.fetch,
  requestId = null,
  session,
}) {
  const { orgId, movementId, productId, warehouseId } = payload;
  const ctx = await loadAnomalyCheckContext({ orgId, movementId, productId, warehouseId, session });
  if ('skipResult' in ctx) return ctx.skipResult;

  const { movement, product } = ctx;
  const features = await computeMovementFeatures({ orgId, movement, product, session });
  const mlResult = await callAnomalyMlService({
    config,
    fetchImpl,
    features,
    requestId: requestId || payload.requestId || null,
  });

  await anomalyRepository.createPredictionLog(
    buildAnomalyPredictionLogDoc({ orgId, movement, features, mlResult }),
    session
  );

  if (!mlResult.isAnomaly) {
    return { deduplicated: false, isAnomaly: false, anomalyScore: mlResult.anomalyScore };
  }

  const alert = await createAnomalyAlertRecord({
    orgId,
    movement,
    product,
    warehouseId: ctx.warehouseId,
    features,
    mlResult,
    session,
  });
  const notification = await recordAnomalyAuditAndNotification({
    orgId,
    movement,
    product,
    alert,
    features,
    mlResult,
    session,
  });

  return {
    deduplicated: false,
    isAnomaly: true,
    alertId: alert._id.toString(),
    anomalyScore: alert.anomalyScore,
    notification,
  };
}
