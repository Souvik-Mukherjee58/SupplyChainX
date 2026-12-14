// Purpose: Analytics queries over ML prediction logs (forecast and delay accuracy), kept apart from the operational KPI queries.
// @ts-check
import mongoose from 'mongoose';
import { StockMovement } from '../inventory/model.js';
import { PredictionLog } from '../anomalies/model.js';

/**
 * @typedef {object} AnalyticsScopeParams
 * @property {mongoose.Types.ObjectId} orgObjId
 * @property {string | undefined} [warehouseId]
 * @property {string | undefined} [supplierId]
 * @property {string | undefined} [productId]
 * @property {{ $gte?: Date, $lte?: Date } | null | undefined} [dateRange]
 */

/** @param {string | undefined} id */
export function toObjectId(id) {
  return id ? new mongoose.Types.ObjectId(id) : null;
}

/** @param {{ orgObjId: mongoose.Types.ObjectId, warehouseId?: string | undefined, log: { createdAt?: Date | undefined, entityId: string, output?: { targetEndDate?: string | Date | undefined, totalPredictedQty?: number | undefined } | null | undefined } }} params */
async function evaluateSingleForecastLog({ orgObjId, warehouseId, log }) {
  const start = log.createdAt ? new Date(log.createdAt) : new Date();
  const end = log.output?.targetEndDate ? new Date(log.output.targetEndDate) : new Date();
  const predQty = Number(log.output?.totalPredictedQty || 0);

  const actMatch = {
    orgId: orgObjId,
    type: 'issue',
    productId: toObjectId(log.entityId),
    createdAt: { $gte: start, $lte: end },
    ...(warehouseId ? { warehouseId: toObjectId(warehouseId) } : {}),
  };

  const [actAgg] = await StockMovement.aggregate([
    { $match: actMatch },
    { $group: { _id: null, actualQty: { $sum: { $abs: '$quantityDelta' } } } },
  ]);

  const actualQty = Number(actAgg?.actualQty || 0);
  const isReady = actualQty > 0 || end <= new Date();
  return { isReady, predQty, actualQty };
}

/** @param {AnalyticsScopeParams} params */
export async function fetchForecastAccuracyStats({ orgObjId, warehouseId, productId, dateRange }) {
  const logs = await PredictionLog.find({
    orgId: orgObjId,
    modelName: 'demand_forecast',
    ...(productId ? { entityType: 'product', entityId: String(productId) } : {}),
    ...(dateRange ? { createdAt: dateRange } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  let absErrorSum = 0;
  let actualSum = 0;
  let predictedSum = 0;
  let evaluatedForecastCount = 0;

  for (const log of logs) {
    const forecastLog =
      /** @type {{ createdAt?: Date | undefined, entityId: string, output?: { targetEndDate?: string | Date | undefined, totalPredictedQty?: number | undefined } | null | undefined }} */ (
        log
      );
    const { isReady, predQty, actualQty } = await evaluateSingleForecastLog({
      orgObjId,
      warehouseId,
      log: forecastLog,
    });
    if (!isReady) continue;
    evaluatedForecastCount += 1;
    predictedSum += predQty;
    actualSum += actualQty;
    absErrorSum += Math.abs(actualQty - predQty);
  }

  let forecastWape = 0;
  if (actualSum > 0) forecastWape = absErrorSum / actualSum;
  else if (evaluatedForecastCount > 0 && predictedSum > 0) forecastWape = 1;

  return {
    evaluatedForecastCount,
    forecastPredictedSum: Number(predictedSum.toFixed(2)),
    forecastActualSum: actualSum,
    forecastAccuracyRate:
      evaluatedForecastCount > 0 ? Number(Math.max(0, 1 - forecastWape).toFixed(4)) : null,
  };
}

/** @param {{ orgObjId: mongoose.Types.ObjectId, dateRange?: { $gte?: Date, $lte?: Date } | null | undefined }} params */
export async function fetchDelayAccuracyStats({ orgObjId, dateRange }) {
  const logs = await PredictionLog.find({
    orgId: orgObjId,
    modelName: 'delivery_delay',
    actualOutcome: { $ne: null },
    ...(dateRange ? { createdAt: dateRange } : {}),
  })
    .select('output actualOutcome')
    .lean();
  const hits = logs.filter((l) => {
    const out = /** @type {{ predictedDelayed?: boolean } | null | undefined} */ (l.output);
    const act = /** @type {{ delayed?: boolean } | null | undefined} */ (l.actualOutcome);
    return Boolean(out?.predictedDelayed) === Boolean(act?.delayed);
  }).length;
  return {
    evaluatedDelayPredictions: logs.length,
    deliveryDelayAccuracyRate: logs.length > 0 ? Number((hits / logs.length).toFixed(4)) : null,
  };
}

/**
 * @param {number} num
 * @param {number} den
 */
export function ratio(num, den) {
  return den > 0 ? Number((num / den).toFixed(4)) : 0;
}
