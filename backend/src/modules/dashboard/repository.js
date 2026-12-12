// @ts-check
import mongoose from 'mongoose';
import { DashboardModels } from './model.js';

const { InventoryBalance, Product, PurchaseOrder, Supplier } = DashboardModels;

function computeInventoryMetrics(balances, products) {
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

export const dashboardRepository = {
  async aggregateSummary({ orgId, months }) {
    const orgObjId = new mongoose.Types.ObjectId(orgId);
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - months);

    const [balances, products, openPosCount, spendByMonthAgg, supplierStatsAgg] = await Promise.all(
      [
        InventoryBalance.find({ orgId: orgObjId })
          .select('productId quantity totalValuePaise')
          .lean(),
        Product.find({ orgId: orgObjId }).select('reorderPoint').lean(),
        PurchaseOrder.countDocuments({
          orgId: orgObjId,
          status: { $in: ['OPEN', 'PARTIALLY_RECEIVED'] },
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
      ]
    );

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
