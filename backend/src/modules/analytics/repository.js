// @ts-check
import mongoose from 'mongoose';
import { InventoryBalance, StockMovement } from '../inventory/model.js';
import { PurchaseOrder } from '../procurement/model.js';
import { Shipment } from '../shipments/model.js';
import { PredictionLog } from '../anomalies/model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('mongoose').PipelineStage} PipelineStage */

/**
 * @typedef {object} AnalyticsScopeParams
 * @property {mongoose.Types.ObjectId} orgObjId
 * @property {string | undefined} [warehouseId]
 * @property {string | undefined} [supplierId]
 * @property {string | undefined} [productId]
 * @property {{ $gte?: Date, $lte?: Date } | null | undefined} [dateRange]
 */

/** @param {string | undefined} id */
function toObjectId(id) {
  return id ? new mongoose.Types.ObjectId(id) : null;
}

/** @param {{ startDate?: Date | string | undefined, endDate?: Date | string | undefined }} params */
function buildDateRange({ startDate, endDate }) {
  /** @type {{ $gte?: Date, $lte?: Date }} */
  const range = {};
  if (startDate) range.$gte = new Date(startDate);
  if (endDate) range.$lte = new Date(endDate);
  return Object.keys(range).length > 0 ? range : null;
}

/** @param {AnalyticsScopeParams} params */
async function fetchBalanceStats({ orgObjId, warehouseId, productId }) {
  /** @type {Record<string, unknown>} */
  const filter = { orgId: orgObjId };
  if (warehouseId) filter.warehouseId = toObjectId(warehouseId);
  if (productId) filter.productId = toObjectId(productId);

  const [stats] = await InventoryBalance.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        totalInventoryValuePaise: { $sum: '$totalValuePaise' },
        totalPositions: { $sum: 1 },
        stockoutPositions: { $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] } },
      },
    },
  ]);
  return stats || { totalInventoryValuePaise: 0, totalPositions: 0, stockoutPositions: 0 };
}

/** @param {AnalyticsScopeParams} params */
async function fetchMovementCogsStats({ orgObjId, warehouseId, productId, dateRange }) {
  /** @type {Record<string, unknown>} */
  const filter = { orgId: orgObjId, type: 'issue' };
  if (warehouseId) filter.warehouseId = toObjectId(warehouseId);
  if (productId) filter.productId = toObjectId(productId);
  if (dateRange) filter.createdAt = dateRange;

  const [stats] = await StockMovement.aggregate([
    { $match: filter },
    {
      $group: {
        _id: null,
        cogsPaise: { $sum: '$totalCostPaise' },
        unitsIssued: { $sum: { $abs: '$quantityDelta' } },
      },
    },
  ]);
  return stats || { cogsPaise: 0, unitsIssued: 0 };
}

/** @param {AnalyticsScopeParams} params */
async function fetchPoFulfilmentStats({ orgObjId, supplierId, warehouseId, productId, dateRange }) {
  /** @type {Record<string, unknown>} */
  const filter = { orgId: orgObjId };
  if (supplierId) filter.supplierId = toObjectId(supplierId);
  if (warehouseId) filter.warehouseId = toObjectId(warehouseId);
  if (productId) filter['items.productId'] = toObjectId(productId);
  if (dateRange) filter.createdAt = dateRange;

  /** @type {PipelineStage[]} */
  const pipeline = [{ $match: filter }, { $unwind: '$items' }];
  if (productId) {
    pipeline.push({ $match: { 'items.productId': toObjectId(productId) } });
  }
  pipeline.push({
    $group: {
      _id: null,
      orderedQty: { $sum: '$items.orderedQty' },
      receivedQty: { $sum: '$items.receivedQty' },
      totalSpendPaise: { $sum: '$items.lineTotalPaise' },
    },
  });
  const [stats] = await PurchaseOrder.aggregate(pipeline);
  return stats || { orderedQty: 0, receivedQty: 0, totalSpendPaise: 0 };
}

/** @param {AnalyticsScopeParams} params */
async function fetchDeliveredShipmentStats({ orgObjId, supplierId, warehouseId, dateRange }) {
  /** @type {Record<string, unknown>} */
  const filter = { orgId: orgObjId, status: 'DELIVERED' };
  if (supplierId) filter.supplierId = toObjectId(supplierId);
  if (warehouseId) filter.warehouseId = toObjectId(warehouseId);
  if (dateRange) filter.createdAt = dateRange;

  const rows = await Shipment.find(filter)
    .select('delayed deliveredAt expectedDeliveryDate')
    .lean();
  const onTimeShipments = rows.filter(
    (s) =>
      !s.delayed &&
      s.deliveredAt &&
      s.expectedDeliveryDate &&
      new Date(s.deliveredAt).getTime() <= new Date(s.expectedDeliveryDate).getTime()
  ).length;
  return { deliveredShipments: rows.length, onTimeShipments };
}

/** @param {{ orgObjId: mongoose.Types.ObjectId, warehouseId?: string | undefined, log: { createdAt?: Date | undefined, entityId: string, output?: { targetEndDate?: string | Date | undefined, totalPredictedQty?: number | undefined } | null | undefined } }} params */
async function evaluateSingleForecastLog({ orgObjId, warehouseId, log }) {
  const start = log.createdAt ? new Date(log.createdAt) : new Date();
  const end = log.output?.targetEndDate ? new Date(log.output.targetEndDate) : new Date();
  const predQty = Number(log.output?.totalPredictedQty || 0);

  /** @type {Record<string, unknown>} */
  const actMatch = {
    orgId: orgObjId,
    type: 'issue',
    productId: toObjectId(log.entityId),
    createdAt: { $gte: start, $lte: end },
  };
  if (warehouseId) actMatch.warehouseId = toObjectId(warehouseId);

  const [actAgg] = await StockMovement.aggregate([
    { $match: actMatch },
    { $group: { _id: null, actualQty: { $sum: { $abs: '$quantityDelta' } } } },
  ]);

  const actualQty = Number(actAgg?.actualQty || 0);
  const isReady = actualQty > 0 || end <= new Date();
  return { isReady, predQty, actualQty };
}

/** @param {AnalyticsScopeParams} params */
async function fetchForecastAccuracyStats({ orgObjId, warehouseId, productId, dateRange }) {
  /** @type {Record<string, unknown>} */
  const filter = { orgId: orgObjId, modelName: 'demand_forecast' };
  if (productId) {
    filter.entityType = 'product';
    filter.entityId = String(productId);
  }
  if (dateRange) filter.createdAt = dateRange;

  const logs = await PredictionLog.find(filter).sort({ createdAt: -1 }).limit(100).lean();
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
async function fetchDelayAccuracyStats({ orgObjId, dateRange }) {
  /** @type {Record<string, unknown>} */
  const filter = { orgId: orgObjId, modelName: 'delivery_delay', actualOutcome: { $ne: null } };
  if (dateRange) filter.createdAt = dateRange;

  const logs = await PredictionLog.find(filter).select('output actualOutcome').lean();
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
function ratio(num, den) {
  return den > 0 ? Number((num / den).toFixed(4)) : 0;
}

export const analyticsRepository = {
  /**
   * @param {{
   *   orgId: IdLike,
   *   startDate?: Date | string | undefined,
   *   endDate?: Date | string | undefined,
   *   warehouseId?: string | undefined,
   *   supplierId?: string | undefined,
   *   productId?: string | undefined
   * }} params
   */
  async aggregateAnalytics({ orgId, startDate, endDate, warehouseId, supplierId, productId }) {
    const orgObjId = new mongoose.Types.ObjectId(String(orgId));
    const dateRange = buildDateRange({ startDate, endDate });

    const [bal, cogs, po, shp, fc, delayAcc] = await Promise.all([
      fetchBalanceStats({ orgObjId, warehouseId, productId }),
      fetchMovementCogsStats({ orgObjId, warehouseId, productId, dateRange }),
      fetchPoFulfilmentStats({ orgObjId, supplierId, warehouseId, productId, dateRange }),
      fetchDeliveredShipmentStats({ orgObjId, supplierId, warehouseId, dateRange }),
      fetchForecastAccuracyStats({ orgObjId, warehouseId, productId, dateRange }),
      fetchDelayAccuracyStats({ orgObjId, dateRange }),
    ]);

    const fulfilmentRate = ratio(po.receivedQty, po.orderedQty);

    return {
      filters: {
        startDate: startDate ? new Date(startDate).toISOString() : null,
        endDate: endDate ? new Date(endDate).toISOString() : null,
        warehouseId: warehouseId || null,
        supplierId: supplierId || null,
        productId: productId || null,
      },
      kpis: {
        inventoryTurnover: ratio(cogs.cogsPaise, bal.totalInventoryValuePaise),
        stockoutRate: ratio(bal.stockoutPositions, bal.totalPositions),
        fulfilmentRate,
        fillRate: fulfilmentRate,
        onTimeDeliveryRate: ratio(shp.onTimeShipments, shp.deliveredShipments),
        forecastAccuracyRate: fc.forecastAccuracyRate,
        deliveryDelayAccuracyRate: delayAcc.deliveryDelayAccuracyRate,
      },
      totals: {
        ...bal,
        ...cogs,
        ...po,
        ...shp,
        ...fc,
        evaluatedDelayPredictions: delayAcc.evaluatedDelayPredictions,
      },
    };
  },
};
