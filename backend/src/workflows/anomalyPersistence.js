// Purpose: Writes for a detected anomaly (alert, audit entry, notification, prediction log document) inside the workflow's transaction.
// @ts-check
import mongoose from 'mongoose';
import { anomalyRepository } from '../modules/anomalies/repository.js';
import { auditService } from '../modules/audit/service.js';
import { notificationRepository } from '../modules/notifications/repository.js';
import { hashMlInputs } from './anomalyFeatureHelpers.js';
import { SYSTEM_REORDER_ACTOR_ID } from './reorderPersistence.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/entities.js').FeatureContributionDto} FeatureContributionDto */
/** @typedef {import('./anomalyFeatureHelpers.js').MovementAnomalyFeatures} MovementAnomalyFeatures */
/** @typedef {import('./anomalyFeatureHelpers.js').MlAnomalyResponse} MlAnomalyResponse */
/** @typedef {import('./anomalyFeatureHelpers.js').MovementLike} MovementLike */
/** @typedef {import('./anomalyFeatureHelpers.js').AnomalyProductLike} AnomalyProductLike */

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
export async function createAnomalyAlertRecord({
  orgId,
  movement,
  product,
  warehouseId,
  features,
  mlResult,
  session,
}) {
  return anomalyRepository.createAlert(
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
    session
  );
}

/**
 * @param {{
 *   orgId: IdLike,
 *   movement: MovementLike,
 *   product: AnomalyProductLike,
 *   alert: { _id: import('mongoose').Types.ObjectId, severity: 'warning' | 'critical', anomalyScore: number, algorithm: string, datasetLabel: string, isSyntheticData: boolean },
 *   features: MovementAnomalyFeatures,
 *   mlResult: MlAnomalyResponse,
 *   session: MongoSession
 * }} params
 */
export async function recordAnomalyAuditAndNotification({
  orgId,
  movement,
  product,
  alert,
  features,
  mlResult,
  session,
}) {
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

  return notificationRepository.create(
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
export function buildAnomalyPredictionLogDoc({ orgId, movement, features, mlResult }) {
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
