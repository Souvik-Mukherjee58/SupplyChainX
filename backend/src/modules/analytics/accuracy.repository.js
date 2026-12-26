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

/**
 * @typedef {{ createdAt?: Date | undefined, entityId: string, output?: { targetEndDate?: string | Date | undefined, totalPredictedQty?: number | undefined, warehouseId?: string | null | undefined, horizonDays?: number | undefined, forecast?: Array<{ date?: string }> | undefined } | null | undefined }} ForecastLogLike
 */

const DAY_MS = 86400 * 1000;

/**
 * The period a forecast covers (audit-3 L3): from its first point's date (the start of the week
 * it was made in) for horizonDays, which is what its total predicts. Older logs without points
 * or a horizon fall back to [requested, targetEndDate].
 * @param {ForecastLogLike} log
 */
function forecastPeriod(log) {
  const first = log.output?.forecast?.[0]?.date;
  const days = log.output?.horizonDays;
  if (first && days) {
    const start = new Date(`${first}T00:00:00.000Z`);
    return { start, end: new Date(start.getTime() + days * DAY_MS) };
  }
  return {
    start: log.createdAt ? new Date(log.createdAt) : new Date(),
    end: log.output?.targetEndDate ? new Date(log.output.targetEndDate) : new Date(),
  };
}

/** @param {ForecastLogLike} log */
function forecastWindow(log) {
  return {
    productId: toObjectId(log.entityId),
    ...forecastPeriod(log),
    // F7: a forecast made for one warehouse is scored against that warehouse's demand only.
    warehouseId: toObjectId(log.output?.warehouseId ?? undefined),
  };
}

/**
 * The part of a forecast that applies to the actuals so far (F7): the whole forecast once its
 * window has ended, otherwise the share of it for the elapsed part of the window.
 * @param {number} predicted
 * @param {{ start: Date, end: Date }} window
 * @param {Date} now
 */
function predictedSoFar(predicted, { start, end }, now) {
  const span = end.getTime() - start.getTime();
  if (now >= end || span <= 0) return predicted;
  return (predicted * Math.max(0, now.getTime() - start.getTime())) / span;
}

/**
 * Actual demand (issued units) in each forecast's window, in one aggregation (audit A9): one
 * $facet branch per forecast over the movements of the products and dates they span, instead of
 * one query per forecast.
 * @param {{ orgObjId: mongoose.Types.ObjectId, warehouseId?: string | undefined, windows: Array<ReturnType<typeof forecastWindow>> }} params
 * @returns {Promise<number[]>}
 */
async function actualsForWindows({ orgObjId, warehouseId, windows }) {
  if (windows.length === 0) return [];
  const facets = Object.fromEntries(
    windows.map((w, i) => [
      `w${i}`,
      [
        {
          $match: {
            productId: w.productId,
            createdAt: { $gte: w.start, $lte: w.end },
            ...(w.warehouseId ? { warehouseId: w.warehouseId } : {}),
          },
        },
        { $group: { _id: null, qty: { $sum: { $abs: '$quantityDelta' } } } },
      ],
    ])
  );
  const [row] = await StockMovement.aggregate([
    {
      $match: {
        orgId: orgObjId,
        type: 'issue',
        productId: { $in: windows.map((w) => w.productId) },
        createdAt: {
          $gte: new Date(Math.min(...windows.map((w) => w.start.getTime()))),
          $lte: new Date(Math.max(...windows.map((w) => w.end.getTime()))),
        },
        ...(warehouseId ? { warehouseId: toObjectId(warehouseId) } : {}),
      },
    },
    { $facet: facets },
  ]);
  return windows.map((_, i) => Number(row?.[`w${i}`]?.[0]?.qty || 0));
}

/** @param {AnalyticsScopeParams} params */
export async function fetchForecastAccuracyStats({ orgObjId, warehouseId, productId, dateRange }) {
  const logs = await PredictionLog.find({
    orgId: orgObjId,
    modelName: 'demand_forecast',
    ...(productId ? { entityType: 'product', entityId: String(productId) } : {}),
    // With a warehouse selected, only that warehouse's forecasts are scored against its demand.
    ...(warehouseId ? { 'output.warehouseId': String(warehouseId) } : {}),
    ...(dateRange ? { createdAt: dateRange } : {}),
    // G5: a declined forecast (no points and a zero total; logged before declined answers
    // stopped being logged) is not a prediction of zero demand.
    $nor: [{ 'output.forecast': { $size: 0 }, 'output.totalPredictedQty': 0 }],
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  const windows = logs.map((log) => forecastWindow(/** @type {ForecastLogLike} */ (log)));
  const actuals = await actualsForWindows({ orgObjId, warehouseId, windows });
  let absErrorSum = 0;
  let actualSum = 0;
  let predictedSum = 0;
  let evaluatedForecastCount = 0;
  const now = new Date();
  logs.forEach((log, i) => {
    const actualQty = actuals[i] ?? 0;
    const window = windows[i];
    // audit-3 L4: open windows count whether or not anything sold yet (pro-rated, F7).
    if (!window) return;
    const total = Number(/** @type {ForecastLogLike} */ (log).output?.totalPredictedQty || 0);
    const predQty = predictedSoFar(total, window, now);
    evaluatedForecastCount += 1;
    predictedSum += predQty;
    actualSum += actualQty;
    absErrorSum += Math.abs(actualQty - predQty);
  });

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
  // Counted in the database, not by loading every evaluated log (audit A9).
  const [row] = await PredictionLog.aggregate([
    {
      $match: {
        orgId: orgObjId,
        modelName: 'delivery_delay',
        actualOutcome: { $ne: null },
        ...(dateRange ? { createdAt: dateRange } : {}),
      },
    },
    {
      $group: {
        _id: null,
        evaluated: { $sum: 1 },
        hits: {
          $sum: {
            $cond: [
              {
                $eq: [
                  { $toBool: { $ifNull: ['$output.predictedDelayed', false] } },
                  { $toBool: { $ifNull: ['$actualOutcome.delayed', false] } },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);
  const evaluated = row?.evaluated ?? 0;
  return {
    evaluatedDelayPredictions: evaluated,
    deliveryDelayAccuracyRate: evaluated > 0 ? Number((row.hits / evaluated).toFixed(4)) : null,
  };
}

/**
 * A rate, or null when there is nothing to measure (an empty denominator): "not measurable",
 * so an org with no deliveries shows N/A instead of a misleading 0% (overnight-7 E1).
 * @param {number} num
 * @param {number} den
 * @returns {number | null}
 */
export function ratio(num, den) {
  return den > 0 ? Number((num / den).toFixed(4)) : null;
}
