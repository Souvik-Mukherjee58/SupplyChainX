// @ts-check
import { AppError } from '../../utils/envelope.js';
import { fetchWithTimeout } from '../../utils/httpFetch.js';
import { observeMlPrediction } from '../../observability/metrics.js';
import { withTransaction } from '../../utils/transactions.js';
import { emitToOrg } from '../../realtime/socket.js';
import { hashMlInputs } from '../../workflows/anomalyWorkflow.js';
import { auditService } from '../audit/service.js';
import { PredictionLog } from '../anomalies/model.js';
import { notificationRepository } from '../notifications/repository.js';
import { procurementRepository } from '../procurement/repository.js';
import { supplierRepository } from '../suppliers/repository.js';
import { Shipment } from './model.js';
import { shipmentRepository } from './repository.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/entities.js').FeatureContributionDto} FeatureContributionDto */
/** @typedef {import('../../types/events.js').NotificationEventPayload} NotificationEventPayload */
/** @typedef {import('../../types/events.js').SocketServerLike} SocketServerLike */

/**
 * @typedef {object} DelayMlInputs
 * @property {number} leadTimeDays
 * @property {number} distanceKm
 * @property {number} carrierReliability
 * @property {number} supplierOnTimeRate
 * @property {number} orderQty
 * @property {number} orderValuePaise
 * @property {number} isPeakSeason
 * @property {number} weatherRiskScore
 */

/**
 * @typedef {object} MlDelayResponse
 * @property {number} delayedProbability
 * @property {boolean} predictedDelayed
 * @property {'low' | 'medium' | 'high'} riskLevel
 * @property {string} [modelVersion]
 * @property {string} [algorithm]
 * @property {boolean} [isSyntheticData]
 * @property {string} [datasetLabel]
 * @property {FeatureContributionDto[]} [featureContributions]
 */

/** @param {string} carrierCode */
function getCarrierReliability(carrierCode) {
  if (carrierCode === 'SIM-EXPRESS' || carrierCode === 'SIM-BACKUP-AIR') return 0.91;
  if (carrierCode === 'SIM-FREIGHT') return 0.84;
  return 0.78;
}

/** @param {{ totalDeliveries?: number | undefined, onTimeDeliveries?: number | undefined } | null} supplier */
function calcSupplierOnTimeRate(supplier) {
  const totalDeliveries = supplier?.totalDeliveries ?? 0;
  if (!supplier || totalDeliveries <= 0) return 0.85;
  return Number(((supplier.onTimeDeliveries ?? 0) / totalDeliveries).toFixed(4));
}

/**
 * @param {{ createdAt?: Date | string | undefined }} shipment
 * @param {number | null | undefined} isPeakSeason
 */
function resolvePeakFlag(shipment, isPeakSeason) {
  if (isPeakSeason !== null && isPeakSeason !== undefined) return isPeakSeason;
  const month = new Date(shipment.createdAt || Date.now()).getUTCMonth() + 1;
  return [10, 11, 12].includes(month) ? 1 : 0;
}

/**
 * @param {{
 *   shipment: { distanceKm?: number | undefined, carrierCode: string, createdAt?: Date | string | undefined },
 *   po: { items?: Array<{ orderedQty?: number }> | undefined, totalAmountPaise?: number | undefined } | null,
 *   supplier: { leadTimeDays?: number | undefined, totalDeliveries?: number | undefined, onTimeDeliveries?: number | undefined } | null,
 *   weatherRiskScore: number,
 *   isPeakSeason: number | null | undefined
 * }} params
 * @returns {DelayMlInputs}
 */
function buildDelayMlInputs({ shipment, po, supplier, weatherRiskScore, isPeakSeason }) {
  const items = po?.items ?? [];
  const orderQty = items.reduce((acc, item) => acc + (item.orderedQty || 0), 0) || 1;
  return {
    leadTimeDays: supplier?.leadTimeDays ?? 7,
    distanceKm: shipment.distanceKm ?? 450,
    carrierReliability: getCarrierReliability(shipment.carrierCode),
    supplierOnTimeRate: calcSupplierOnTimeRate(supplier),
    orderQty,
    orderValuePaise: po?.totalAmountPaise ?? 0,
    isPeakSeason: resolvePeakFlag(shipment, isPeakSeason),
    weatherRiskScore,
  };
}

/**
 * @param {Response} response
 * @returns {Promise<MlDelayResponse>}
 */
async function readMlDelayJson(response) {
  return response.json();
}

/**
 * @param {{ config: AppConfig, fetchImpl: FetchFn, mlInputs: DelayMlInputs, requestId?: string | null | undefined }} params
 * @returns {Promise<MlDelayResponse>}
 */
async function fetchDelayMlPrediction({ config, fetchImpl, mlInputs, requestId = null }) {
  const startNs = process.hrtime.bigint();
  /** @type {Response} */
  let response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      `${config.ML_SERVICE_URL}/predict/delivery-delay`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Token': config.ML_INTERNAL_TOKEN,
        },
        body: JSON.stringify(mlInputs),
        timeoutMs: config.ML_TIMEOUT_MS || 5000,
        requestId,
      }
    );
  } catch {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    observeMlPrediction({ model: 'delivery_delay', outcome: 'error', durationSec });
    throw new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML delivery-delay service is unreachable');
  }
  const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
  if (!response.ok) {
    observeMlPrediction({
      model: 'delivery_delay',
      outcome: `http_${response.status}`,
      durationSec,
    });
    throw new AppError(502, 'ML_SERVICE_ERROR', 'ML delivery-delay service returned an error');
  }
  const mlResult = await readMlDelayJson(response);
  observeMlPrediction({
    model: 'delivery_delay',
    version: mlResult.modelVersion || 'active',
    outcome: 'ok',
    durationSec,
  });
  return mlResult;
}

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
      recipientRoles: ['owner', 'supply_chain_manager', 'warehouse_manager', 'procurement_manager'],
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
    const [log] = await PredictionLog.create(
      [
        {
          orgId,
          modelName: 'delivery_delay',
          modelVersion: mlResult.modelVersion || 'active',
          algorithm: mlResult.algorithm || 'xgboost_calibrated',
          isSyntheticData: mlResult.isSyntheticData ?? true,
          datasetLabel: mlResult.datasetLabel || 'synthetic',
          entityType: 'shipment',
          entityId: shipment._id.toString(),
          inputsHash: hashMlInputs(mlInputs),
          inputs: mlInputs,
          output: {
            delayedProbability: mlResult.delayedProbability,
            predictedDelayed: mlResult.predictedDelayed,
            riskLevel: mlResult.riskLevel,
          },
          featureContributions: mlResult.featureContributions || [],
        },
      ],
      { session }
    );
    if (!log) throw new Error('Failed to persist delay prediction log');

    await Shipment.updateOne(
      { _id: shipment._id, orgId },
      {
        $set: {
          latestDelayPrediction: {
            predictionLogId: log._id.toString(),
            ...mlResult,
            predictedAt: new Date(),
          },
        },
      },
      { session }
    );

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
