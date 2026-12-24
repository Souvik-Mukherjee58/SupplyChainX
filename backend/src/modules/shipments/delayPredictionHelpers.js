// Purpose: Builds ML delay-prediction inputs and calls the ML service with timeout and typed error mapping.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import {
  carrierReliability,
  isPeakMonth,
  supplierOnTimeRate,
} from '../../integrations/mlFeatureMath.js';
import { postMl } from '../../integrations/mlHttp.js';
import { notificationRepository } from '../notifications/repository.js';
import { SHIPMENT_ALERT_ROLES } from '@supplychainx/shared/domain';
import { mlDelayAnswerSchema } from '../../integrations/mlContracts.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/entities.js').FeatureContributionDto} FeatureContributionDto */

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

/** @typedef {import('../../integrations/mlContracts.js').MlDelayResponse} MlDelayResponse */

/** @param {{ totalDeliveries?: number | undefined, onTimeDeliveries?: number | undefined } | null} supplier */
function supplierRate(supplier) {
  const history = supplier ?? {};
  return supplierOnTimeRate(history.onTimeDeliveries, history.totalDeliveries);
}

/**
 * @param {{ createdAt?: Date | string | undefined }} shipment
 * @param {number | null | undefined} isPeakSeason
 */
function resolvePeakFlag(shipment, isPeakSeason) {
  if (isPeakSeason !== null && isPeakSeason !== undefined) return isPeakSeason;
  return isPeakMonth(new Date(shipment.createdAt || Date.now()).getTime());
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
export function buildDelayMlInputs({ shipment, po, supplier, weatherRiskScore, isPeakSeason }) {
  const items = po?.items ?? [];
  const orderQty = items.reduce((acc, item) => acc + (item.orderedQty || 0), 0) || 1;
  return {
    leadTimeDays: supplier?.leadTimeDays ?? 7,
    distanceKm: shipment.distanceKm ?? 450,
    carrierReliability: carrierReliability(shipment.carrierCode),
    supplierOnTimeRate: supplierRate(supplier),
    orderQty,
    orderValuePaise: po?.totalAmountPaise ?? 0,
    isPeakSeason: resolvePeakFlag(shipment, isPeakSeason),
    weatherRiskScore,
  };
}

/**
 * The delivery-delay prediction, under one deadline and checked against the contract (H4).
 * Unreachable or timed out: 503. An error status or an invalid answer: 502.
 * @param {{ config: AppConfig, fetchImpl: FetchFn, mlInputs: DelayMlInputs, requestId?: string | null | undefined }} params
 * @returns {Promise<MlDelayResponse>}
 */
export async function fetchDelayMlPrediction({ config, fetchImpl, mlInputs, requestId = null }) {
  const result = await postMl({
    config,
    fetchImpl,
    path: '/predict/delivery-delay',
    payload: mlInputs,
    model: 'delivery_delay',
    schema: mlDelayAnswerSchema,
    requestId,
  });
  if (result.outcome === 'unreachable') {
    throw new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML delivery-delay service is unreachable');
  }
  if (result.outcome === 'http_error') {
    throw new AppError(502, 'ML_SERVICE_ERROR', 'ML delivery-delay service returned an error');
  }
  if (result.outcome === 'bad_response') {
    throw new AppError(
      502,
      'ML_SERVICE_ERROR',
      'ML delivery-delay service returned an invalid response',
      { reason: result.reason }
    );
  }
  return /** @type {MlDelayResponse} */ (result.data);
}

/**
 * A high-risk prediction alerts the shipment roles (Workflow B); otherwise null.
 * @param {{
 *   orgId: import('../../types/common.js').IdLike,
 *   shipment: { _id: import('mongoose').Types.ObjectId, shipmentNumber: string, purchaseOrderId: import('../../types/common.js').IdLike },
 *   po: { _id: import('mongoose').Types.ObjectId, poNumber: string, status: string } | null,
 *   mlResult: MlDelayResponse,
 *   session: import('../../types/common.js').MongoSession
 * }} params
 */
export async function createDelayNotificationIfNeeded({ orgId, shipment, po, mlResult, session }) {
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
