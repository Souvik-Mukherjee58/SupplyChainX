// Purpose: Persistence for dashboard; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import mongoose from 'mongoose';
import { DashboardModels } from './model.js';
import { OPEN_PO_STATUSES } from '@supplychainx/shared/domain';

/** @typedef {import('../../types/common.js').IdLike} IdLike */

const { InventoryBalance, Product, PurchaseOrder, Supplier } = DashboardModels;

/**
 * Inventory value, units and low-stock count, computed in the database (audit A8): every balance
 * of the org is summed server-side, with its product's reorder point looked up by _id, instead of
 * loading all balances and products into the API process.
 * @param {mongoose.Types.ObjectId} orgObjId
 * @returns {Promise<{ inventoryValuePaise: number, totalUnits: number, lowStockCount: number }>}
 */
async function aggregateInventoryMetrics(orgObjId) {
  const [row] = await InventoryBalance.aggregate([
    { $match: { orgId: orgObjId } },
    // A plain equality $lookup: MongoDB joins it on the _id index in one pass. With an inner
    // pipeline it runs a sub-pipeline per balance, 10x slower at 10,000 balances (847 ms vs
    // 82 ms on 7.0.14; the k6 smoke run caught it).
    {
      $lookup: {
        from: Product.collection.collectionName,
        localField: 'productId',
        foreignField: '_id',
        as: 'product',
      },
    },
    {
      $project: {
        quantity: 1,
        totalValuePaise: 1,
        product: { $map: { input: '$product', as: 'p', in: { reorderPoint: '$$p.reorderPoint' } } },
      },
    },
    {
      $group: {
        _id: null,
        inventoryValuePaise: { $sum: { $ifNull: ['$totalValuePaise', 0] } },
        totalUnits: { $sum: { $ifNull: ['$quantity', 0] } },
        lowStockCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $gt: [{ $size: '$product' }, 0] },
                  {
                    $lte: [
                      '$quantity',
                      { $ifNull: [{ $arrayElemAt: ['$product.reorderPoint', 0] }, 0] },
                    ],
                  },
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
  return {
    inventoryValuePaise: row?.inventoryValuePaise ?? 0,
    totalUnits: row?.totalUnits ?? 0,
    lowStockCount: row?.lowStockCount ?? 0,
  };
}

/**
 * @param {mongoose.Types.ObjectId} orgObjId
 * @param {Date} cutoff
 */
async function fetchDashboardRawStats(orgObjId, cutoff) {
  return Promise.all([
    aggregateInventoryMetrics(orgObjId),
    PurchaseOrder.countDocuments({
      orgId: orgObjId,
      status: { $in: [...OPEN_PO_STATUSES] },
    }),
    PurchaseOrder.aggregate([
      { $match: { orgId: orgObjId, createdAt: { $gte: cutoff } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
          spendPaise: { $sum: '$totalAmountPaise' },
          orderCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Supplier.aggregate([
      { $match: { orgId: orgObjId } },
      {
        $group: {
          _id: null,
          totalDeliveries: { $sum: '$totalDeliveries' },
          onTimeDeliveries: { $sum: '$onTimeDeliveries' },
        },
      },
    ]),
  ]);
}

export const dashboardRepository = {
  /**
   * @param {{ orgId: IdLike, months: number }} params
   */
  async aggregateSummary({ orgId, months }) {
    const orgObjId = new mongoose.Types.ObjectId(String(orgId));
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - months);

    const [inventory, openPosCount, spendByMonthAgg, supplierStatsAgg] =
      await fetchDashboardRawStats(orgObjId, cutoff);
    const { inventoryValuePaise, totalUnits, lowStockCount } = inventory;
    const supRow = supplierStatsAgg[0] || { totalDeliveries: 0, onTimeDeliveries: 0 };
    const supplierOnTimeRatePct =
      supRow.totalDeliveries > 0
        ? Math.round((supRow.onTimeDeliveries / supRow.totalDeliveries) * 1000) / 10
        : null;

    return {
      inventoryValuePaise,
      totalUnits,
      lowStockCount,
      openPosCount,
      spendByMonth: spendByMonthAgg.map((row) => ({
        month: row._id,
        spendPaise: row.spendPaise,
        orderCount: row.orderCount,
      })),
      supplierOnTimeRatePct,
      supplierDeliveriesTotal: supRow.totalDeliveries,
    };
  },
};
