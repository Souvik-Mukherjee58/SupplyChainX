// Purpose: Delivery-delay prediction use case: calls ML, logs the prediction, and audits it for later accuracy checks.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { withTransaction } from '../../utils/transactions.js';
import { emitToOrg } from '../../realtime/socket.js';
import { hashMlInputs } from '../../workflows/anomalyWorkflow.js';
import { auditService } from '../audit/service.js';
import { anomalyRepository } from '../anomalies/repository.js';
import { notificationRepository } from '../notifications/repository.js';
import { procurementRepository } from '../procurement/repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { shipmentRepository } from './repository.js';
import { buildDelayMlInputs, fetchDelayMlPrediction } from './delayPredictionHelpers.js';
import { SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/events.js').SocketServerLike} SocketServerLike */
/** @typedef {import('./delayPredictionHelpers.js').DelayMlInputs} DelayMlInputs */
/** @typedef {import('./delayPredictionHelpers.js').MlDelayResponse} MlDelayResponse */

/**
 * @param {{
 *   orgId: IdLike,
 *   shipment: { _id: import('mongoose').Types.ObjectId, shipmentNumber: string, purchaseOrderId: IdLike },
 *   po: { _id: import('mongoose').Types.ObjectId, poNumber: string, status: string } | null,
 *   mlResult: MlDelayResponse,
 *   session: MongoSession
 * }} params
 */
async function createDelayNotificationIfNeeded({ orgId, shipment, po, mlResult, session }) {
  if (!mlResult.predictedDelayed) return null;
  const affectedPos = po
    ? [{ purchaseOrderId: po._id.toString(), poNumber: po.poNumber, status: po.status }]
    : [];
  return notificationRepository.create(
    {
      orgId,
      type: 'shipment_delayed',
      severity: mlResult.riskLevel === 'high' ? 'critical' : 'warning',
      title: `Predicted delivery delay risk: ${shipment.shipmentNumber}`,
      message: `ML predicted ${Math.round(mlResult.delayedProbability * 100)}% delay risk (${mlResult.riskLevel}) impacting PO ${po?.poNumber || shipment.purchaseOrderId}.`,
      recipientRoles: [...SHIPMENT_ALERT_ROLES],
      entityType: 'shipment',
      entityId: shipment._id.toString(),
      metadata: {
        workflow: 'B',
        shipmentNumber: shipment.shipmentNumber,
        delayedProbability: mlResult.delayedProbability,
        riskLevel: mlResult.riskLevel,
        affectedPos,
        isSyntheticData: true,
      },
    },
    session
  );
}

/**
 * @param {{
 *   orgId: IdLike,
 *   shipmentId: import('mongoose').Types.ObjectId,
 *   mlInputs: DelayMlInputs,
 *   mlResult: MlDelayResponse,
 *   session: MongoSession
 * }} params
 */
async function recordDelayPredictionLogAndUpdate({
  orgId,
  shipmentId,
  mlInputs,
  mlResult,
  session,
}) {
  const log = await anomalyRepository.createPredictionLog(
    {
      orgId,
      modelName: 'delivery_delay',
      modelVersion: mlResult.modelVersion || 'active',
      algorithm: mlResult.algorithm || 'xgboost_calibrated',
      isSyntheticData: mlResult.isSyntheticData ?? true,
      datasetLabel: mlResult.datasetLabel || 'synthetic',
      entityType: 'shipment',
      entityId: shipmentId.toString(),
      inputsHash: hashMlInputs(mlInputs),
      inputs: mlInputs,
      output: {
        delayedProbability: mlResult.delayedProbability,
        predictedDelayed: mlResult.predictedDelayed,
        riskLevel: mlResult.riskLevel,
      },
      featureContributions: mlResult.featureContributions || [],
    },
    session
  );
  await shipmentRepository.updateLatestDelayPrediction(
    {
      shipmentId,
      orgId,
      prediction: {
        predictionLogId: log._id.toString(),
        ...mlResult,
        predictedAt: new Date(),
      },
    },
    session
  );
  return log;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   shipment: { _id: import('mongoose').Types.ObjectId, shipmentNumber: string, purchaseOrderId: IdLike },
 *   po: { _id: import('mongoose').Types.ObjectId, poNumber: string, status: string } | null,
 *   mlInputs: DelayMlInputs,
 *   mlResult: MlDelayResponse,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   requestId?: string | null | undefined
 * }} params
 */
async function persistDelayPredictionInTx({
  orgId,
  shipment,
  po,
  mlInputs,
  mlResult,
  actorUserId,
  actorRole,
  requestId,
}) {
  return withTransaction(async (session) => {
    const log = await recordDelayPredictionLogAndUpdate({
      orgId,
      shipmentId: shipment._id,
      mlInputs,
      mlResult,
      session,
    });
    const notification = await createDelayNotificationIfNeeded({
      orgId,
      shipment,
      po,
      mlResult,
      session,
    });
    await auditService.record(
      {
        orgId,
        actorUserId,
        actorRole,
        action: 'shipment.predict_delay',
        resource: 'shipments',
        resourceId: shipment._id,
        details: {
          delayedProbability: mlResult.delayedProbability,
          riskLevel: mlResult.riskLevel,
          modelVersion: mlResult.modelVersion,
          datasetLabel: mlResult.datasetLabel || 'synthetic',
        },
        requestId,
      },
      session
    );
    return {
      result: {
        shipmentId: shipment._id.toString(),
        predictionLogId: log._id.toString(),
        inputsHash: log.inputsHash,
        affectedPos: po ? [{ purchaseOrderId: po._id.toString(), poNumber: po.poNumber }] : [],
        ...mlResult,
      },
      notification,
    };
  });
}

/**
 * Predicts delivery delay risk via ML service, logs prediction inputs/hash/version,
 * and triggers Workflow B risk alert & notification for affected POs when delayed is predicted.
 * @param {{
 *   orgId: IdLike,
 *   id: string,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   requestId?: string | null | undefined,
 *   config: AppConfig,
 *   fetchImpl?: FetchFn,
 *   io?: SocketServerLike | null | undefined,
 *   weatherRiskScore?: number,
 *   isPeakSeason?: number | null | undefined
 * }} params
 */
export async function executePredictDeliveryDelay({
  orgId,
  id,
  actorUserId,
  actorRole,
  requestId,
  config,
  fetchImpl = globalThis.fetch,
  io = null,
  weatherRiskScore = 0.25,
  isPeakSeason = null,
}) {
  const shipment = await shipmentRepository.findByIdAndOrg(id, orgId);
  if (!shipment) {
    throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
  }

  const [po, supplier] = await Promise.all([
    procurementRepository.findPurchaseOrderByIdAndOrg(shipment.purchaseOrderId, orgId),
    supplierRepository.findByIdAndOrg(shipment.supplierId, orgId),
  ]);

  const mlInputs = buildDelayMlInputs({ shipment, po, supplier, weatherRiskScore, isPeakSeason });
  const mlResult = await fetchDelayMlPrediction({ config, fetchImpl, mlInputs, requestId });

  const { result, notification } = await persistDelayPredictionInTx({
    orgId,
    shipment,
    po,
    mlInputs,
    mlResult,
    actorUserId,
    actorRole,
    requestId,
  });

  if (io && notification) {
    emitToOrg(io, orgId, 'notification:created', notification);
  }

  return result;
}
