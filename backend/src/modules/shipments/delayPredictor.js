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

function getCarrierReliability(carrierCode) {
  if (carrierCode === 'SIM-EXPRESS' || carrierCode === 'SIM-BACKUP-AIR') return 0.91;
  if (carrierCode === 'SIM-FREIGHT') return 0.84;
  return 0.78;
}

function calcSupplierOnTimeRate(supplier) {
  const totalDeliveries = supplier?.totalDeliveries ?? 0;
  if (!supplier || totalDeliveries <= 0) return 0.85;
  return Number((supplier.onTimeDeliveries / totalDeliveries).toFixed(4));
}

function resolvePeakFlag(shipment, isPeakSeason) {
  if (isPeakSeason !== null) return isPeakSeason;
  const month = new Date(shipment.createdAt || Date.now()).getUTCMonth() + 1;
  return [10, 11, 12].includes(month) ? 1 : 0;
}

function buildDelayMlInputs({ shipment, po, supplier, weatherRiskScore, isPeakSeason }) {
  const items = /** @type {any[]} */ (po?.items ?? []);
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

async function fetchDelayMlPrediction({ config, fetchImpl, mlInputs, requestId = null }) {
  const startNs = process.hrtime.bigint();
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
  const mlResult = await response.json();
  observeMlPrediction({
    model: 'delivery_delay',
    version: mlResult.modelVersion || 'active',
    outcome: 'ok',
    durationSec,
  });
  return mlResult;
}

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

async function persistDelayPredictionInTx({
  orgId,
  shipment,
  po,
  mlInputs,
  mlResult,
  actorUserId,
  actorRole,
  requestId,
  onNotification,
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

    onNotification(
      await createDelayNotificationIfNeeded({ orgId, shipment, po, mlResult, session })
    );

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
      shipmentId: shipment._id.toString(),
      predictionLogId: log._id.toString(),
      inputsHash: log.inputsHash,
      affectedPos: po ? [{ purchaseOrderId: po._id.toString(), poNumber: po.poNumber }] : [],
      ...mlResult,
    };
  });
}

/**
 * Predicts delivery delay risk via ML service, logs prediction inputs/hash/version,
 * and triggers Workflow B risk alert & notification for affected POs when delayed is predicted.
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
  let delayNotification = null;

  const result = await persistDelayPredictionInTx({
    orgId,
    shipment,
    po,
    mlInputs,
    mlResult,
    actorUserId,
    actorRole,
    requestId,
    onNotification: (n) => {
      delayNotification = n;
    },
  });

  if (io && delayNotification) {
    emitToOrg(io, orgId, 'notification:created', delayNotification);
  }

  return result;
}
