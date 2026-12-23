// Purpose: Persistence for dashboard; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import mongoose from 'mongoose';
import { DashboardModels } from './model.js';
import { OPEN_PO_STATUSES } from '@supplychainx/shared/domain';

/** @typedef {import('../../types/common.js').IdLike} IdLike */

const { InventoryBalance, Product, PurchaseOrder, Supplier } = DashboardModels;

/**
 * @param {Array<{ productId?: IdLike, quantity: number, totalValuePaise: number }>} balances
 * @param {Array<{ _id: IdLike, reorderPoint?: number | undefined }>} products
 */
function computeInventoryMetrics(balances, products) {
  /** @type {Map<string, number>} */
  const reorderMap = new Map();
  for (const prod of products) {
    reorderMap.set(prod._id.toString(), prod.reorderPoint ?? 0);
  }
  let inventoryValuePaise = 0;
  let totalUnits = 0;
  let lowStockCount = 0;
  for (const bal of balances) {
    inventoryValuePaise += bal.totalValuePaise || 0;
    totalUnits += bal.quantity || 0;
    const prodKey = bal.productId?.toString();
    const reorderPoint = prodKey ? reorderMap.get(prodKey) : undefined;
    if (reorderPoint !== undefined && bal.quantity <= reorderPoint) {
      lowStockCount += 1;
    }
  }
  return { inventoryValuePaise, totalUnits, lowStockCount };
}

/**
 * @param {mongoose.Types.ObjectId} orgObjId
 * @param {Date} cutoff
 */
async function fetchDashboardRawStats(orgObjId, cutoff) {
  return Promise.all([
    InventoryBalance.find({ orgId: orgObjId }).select('productId quantity totalValuePaise').lean(),
    Product.find({ orgId: orgObjId }).select('reorderPoint').lean(),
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

    const [balances, products, openPosCount, spendByMonthAgg, supplierStatsAgg] =
      await fetchDashboardRawStats(orgObjId, cutoff);

    const { inventoryValuePaise, totalUnits, lowStockCount } = computeInventoryMetrics(
      balances,
      products
    );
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
