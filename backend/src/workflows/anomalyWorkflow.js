// @ts-check
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { fetchWithTimeout } from '../utils/httpFetch.js';
import { observeMlPrediction } from '../observability/metrics.js';
import { Product } from '../modules/products/model.js';
import { StockMovement } from '../modules/inventory/model.js';
import { AnomalyAlert, PredictionLog } from '../modules/anomalies/model.js';
import { auditService } from '../modules/audit/service.js';
import { notificationRepository } from '../modules/notifications/repository.js';
import { SYSTEM_REORDER_ACTOR_ID } from './reorderWorkflow.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/entities.js').FeatureContributionDto} FeatureContributionDto */
/** @typedef {import('../types/events.js').AnomalyCheckEventPayload} AnomalyCheckEventPayload */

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
  const priorMovements = await StockMovement.find({
    orgId,
    productId: product._id,
    _id: { $ne: movement._id },
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .session(session)
    .lean();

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
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   features: MovementAnomalyFeatures,
 *   requestId: string | null
 * }} params
 */
async function postAnomalyRequest({ config, fetchImpl, features, requestId }) {
  return fetchWithTimeout(fetchImpl, `${config.ML_SERVICE_URL}/predict/inventory-anomaly`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Internal-Token': config.ML_INTERNAL_TOKEN,
    },
    body: JSON.stringify(features),
    timeoutMs: config.ML_TIMEOUT_MS ?? 5000,
    requestId,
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
 *   requestId?: string | null
 * }} params
 * @returns {Promise<MlAnomalyResponse>}
 */
async function callAnomalyMlService({ config, fetchImpl, features, requestId = null }) {
  if (!config?.ML_SERVICE_URL || !config?.ML_INTERNAL_TOKEN || typeof fetchImpl !== 'function') {
    throw new Error('ML_SERVICE_URL is required for Workflow C anomaly detection');
  }
  const startNs = process.hrtime.bigint();
  /** @type {Response} */
  let resp;
  try {
    resp = await postAnomalyRequest({ config, fetchImpl, features, requestId });
  } catch (err) {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    observeMlPrediction({ model: 'inventory_anomaly', outcome: 'error', durationSec });
    throw err;
  }
  const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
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

/**
 * @param {{
 *   orgId: IdLike,
 *   movement: MovementLike,
 *   product: AnomalyProductLike,
 *   warehouseId: IdLike,
 *   features: MovementAnomalyFeatures,
 *   mlResult: MlAnomalyResponse,
 *   session: MongoSession
 * }} params
 */
async function createAnomalyAlertAndNotify({
  orgId,
  movement,
  product,
  warehouseId,
  features,
  mlResult,
  session,
}) {
  const [alert] = await AnomalyAlert.create(
    [
      {
        orgId,
        movementId: movement._id,
        productId: product._id,
        warehouseId,
        anomalyScore: mlResult.anomalyScore,
        severity: mlResult.severity === 'critical' ? 'critical' : 'warning',
        algorithm: mlResult.algorithm || 'robust_zscore',
        modelVersion: mlResult.modelVersion || 'unknown',
        isSyntheticData: mlResult.isSyntheticData ?? true,
        datasetLabel: mlResult.datasetLabel || 'synthetic',
        featureContributions: mlResult.featureContributions || [],
        status: 'OPEN',
        notes: `Workflow C detected anomalous ${movement.type} of ${features.absQty} units (ratio ${features.qtyToAvgRatio}x avg, z=${features.qtyZVsProduct})`,
      },
    ],
    { session }
  );
  if (!alert) {
    throw new Error('Failed to persist anomaly alert');
  }

  await auditService.record(
    {
      orgId,
      actorUserId: new mongoose.Types.ObjectId(SYSTEM_REORDER_ACTOR_ID),
      actorRole: 'system_worker',
      action: 'anomaly.detected',
      resource: 'anomalies',
      resourceId: alert._id,
      details: {
        sku: product.sku,
        movementId: movement._id.toString(),
        anomalyScore: alert.anomalyScore,
        severity: alert.severity,
        datasetLabel: alert.datasetLabel,
      },
    },
    session
  );

  const notification = await notificationRepository.create(
    {
      orgId,
      type: 'anomaly_alert',
      severity: alert.severity,
      title: `Inventory anomaly detected: ${product.sku}`,
      message: `Unusual ${movement.type} of ${features.absQty} units (score ${alert.anomalyScore}) flagged by ${alert.algorithm} (trained on ${alert.datasetLabel} baseline).`,
      recipientRoles: ['owner', 'supply_chain_manager', 'inventory_manager'],
      entityType: 'anomaly_alert',
      entityId: alert._id.toString(),
      metadata: {
        alertId: alert._id.toString(),
        sku: product.sku,
        anomalyScore: alert.anomalyScore,
        datasetLabel: alert.datasetLabel,
        isSyntheticData: alert.isSyntheticData,
        featureContributions: (mlResult.featureContributions || []).slice(0, 3),
      },
    },
    session
  );

  return { alert, notification };
}

/**
 * @param {{
 *   orgId: IdLike,
 *   movement: MovementLike,
 *   features: MovementAnomalyFeatures,
 *   mlResult: MlAnomalyResponse
 * }} params
 * @returns {{
 *   orgId: IdLike,
 *   modelName: 'inventory_anomaly',
 *   modelVersion: string,
 *   algorithm: string,
 *   isSyntheticData: boolean,
 *   datasetLabel: string,
 *   entityType: 'stock_movement',
 *   entityId: string,
 *   inputsHash: string,
 *   inputs: MovementAnomalyFeatures,
 *   output: { isAnomaly: boolean, anomalyScore: number, severity: 'normal' | 'warning' | 'critical' | undefined },
 *   featureContributions: FeatureContributionDto[]
 * }}
 */
function buildAnomalyPredictionLogDoc({ orgId, movement, features, mlResult }) {
  return {
    orgId,
    modelName: 'inventory_anomaly',
    modelVersion: mlResult.modelVersion || 'unknown',
    algorithm: mlResult.algorithm || 'robust_zscore',
    isSyntheticData: mlResult.isSyntheticData ?? true,
    datasetLabel: mlResult.datasetLabel || 'synthetic',
    entityType: 'stock_movement',
    entityId: movement._id.toString(),
    inputsHash: hashMlInputs(features),
    inputs: features,
    output: {
      isAnomaly: mlResult.isAnomaly,
      anomalyScore: mlResult.anomalyScore,
      severity: mlResult.severity,
    },
    featureContributions: mlResult.featureContributions ?? [],
  };
}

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

  const existingAlert = await AnomalyAlert.findOne({ orgId, movementId }).session(session).lean();
  if (existingAlert) {
    return {
      skipResult: { deduplicated: true, isAnomaly: true, alertId: existingAlert._id.toString() },
    };
  }

  const movement = await StockMovement.findOne({ _id: movementId, orgId }).session(session).lean();
  const product = await Product.findOne({ _id: productId, orgId }).session(session).lean();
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
  const ctx = await loadAnomalyCheckContext({
    orgId,
    movementId,
    productId,
    warehouseId,
    session,
  });
  if ('skipResult' in ctx) return ctx.skipResult;

  const { movement, product } = ctx;
  const features = await computeMovementFeatures({ orgId, movement, product, session });
  const mlResult = await callAnomalyMlService({
    config,
    fetchImpl,
    features,
    requestId: requestId || payload.requestId || null,
  });

  await PredictionLog.create(
    [buildAnomalyPredictionLogDoc({ orgId, movement, features, mlResult })],
    { session }
  );

  if (!mlResult.isAnomaly) {
    return { deduplicated: false, isAnomaly: false, anomalyScore: mlResult.anomalyScore };
  }

  const { alert, notification } = await createAnomalyAlertAndNotify({
    orgId,
    movement,
    product,
    warehouseId: ctx.warehouseId,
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
