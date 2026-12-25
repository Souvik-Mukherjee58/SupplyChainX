// Purpose: Persistence for analytics; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import mongoose from 'mongoose';
import { InventoryBalance, StockMovement } from '../inventory/model.js';
import { PurchaseOrder } from '../procurement/model.js';
import { Shipment } from '../shipments/model.js';
import {
  fetchDelayAccuracyStats,
  fetchForecastAccuracyStats,
  ratio,
  toObjectId,
} from './accuracy.repository.js';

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

const DAY_MS = 86400 * 1000;

/**
 * The last instant an end date covers (G9): a date-only value arrives as midnight UTC and means
 * the whole of that day; any other instant is kept as given.
 * @param {Date} end
 */
function inclusiveEnd(end) {
  return end.getTime() % DAY_MS === 0 ? new Date(end.getTime() + DAY_MS - 1) : end;
}

/** @param {{ startDate?: Date | string | undefined, endDate?: Date | string | undefined }} params */
function buildDateRange({ startDate, endDate }) {
  /** @type {{ $gte?: Date, $lte?: Date }} */
  const range = {};
  if (startDate) range.$gte = new Date(startDate);
  if (endDate) range.$lte = inclusiveEnd(new Date(endDate));
  return Object.keys(range).length > 0 ? range : null;
}

/** @param {AnalyticsScopeParams} params */
async function fetchBalanceStats({ orgObjId, warehouseId, productId }) {
  const filter = {
    orgId: orgObjId,
    ...(warehouseId ? { warehouseId: toObjectId(warehouseId) } : {}),
    ...(productId ? { productId: toObjectId(productId) } : {}),
  };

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
  const filter = {
    orgId: orgObjId,
    type: 'issue',
    ...(warehouseId ? { warehouseId: toObjectId(warehouseId) } : {}),
    ...(productId ? { productId: toObjectId(productId) } : {}),
    ...(dateRange ? { createdAt: dateRange } : {}),
  };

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
  const filter = {
    orgId: orgObjId,
    ...(supplierId ? { supplierId: toObjectId(supplierId) } : {}),
    ...(warehouseId ? { warehouseId: toObjectId(warehouseId) } : {}),
    ...(productId ? { 'items.productId': toObjectId(productId) } : {}),
    ...(dateRange ? { createdAt: dateRange } : {}),
  };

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
  // Counted in the database, not by loading every delivered shipment (audit A9).
  const [row] = await Shipment.aggregate([
    {
      $match: {
        orgId: orgObjId,
        status: 'DELIVERED',
        ...(supplierId ? { supplierId: toObjectId(supplierId) } : {}),
        ...(warehouseId ? { warehouseId: toObjectId(warehouseId) } : {}),
        ...(dateRange ? { createdAt: dateRange } : {}),
      },
    },
    {
      $group: {
        _id: null,
        delivered: { $sum: 1 },
        onTime: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $ne: ['$delayed', true] },
                  { $eq: [{ $type: '$deliveredAt' }, 'date'] },
                  { $eq: [{ $type: '$expectedDeliveryDate' }, 'date'] },
                  { $lte: ['$deliveredAt', '$expectedDeliveryDate'] },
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
  return { deliveredShipments: row?.delivered ?? 0, onTimeShipments: row?.onTime ?? 0 };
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
