// Purpose: Builds ML delay-prediction inputs and calls the ML service with timeout and typed error mapping.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import {
  carrierReliability,
  isPeakMonth,
  supplierOnTimeRate,
} from '../../integrations/mlFeatureMath.js';
import { fetchWithTimeout } from '../../utils/httpFetch.js';
import { observeMlPrediction } from '../../observability/metrics.js';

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
export async function fetchDelayMlPrediction({ config, fetchImpl, mlInputs, requestId = null }) {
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
