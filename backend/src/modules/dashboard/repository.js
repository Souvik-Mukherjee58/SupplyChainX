// @ts-check
import mongoose from 'mongoose';
import { DashboardModels } from './model.js';

const { InventoryBalance, PurchaseOrder, Supplier } = DashboardModels;

export const dashboardRepository = {
  async aggregateSummary({ orgId, months }) {
    const orgObjId = new mongoose.Types.ObjectId(orgId);
    const cutoff = new Date();
    cutoff.setUTCMonth(cutoff.getUTCMonth() - months);

    const [inventoryTotals, lowStockAgg, openPosCount, spendByMonthAgg, supplierStatsAgg] =
      await Promise.all([
        InventoryBalance.aggregate([
          { $match: { orgId: orgObjId } },
          {
            $group: {
              _id: null,
              inventoryValuePaise: { $sum: '$totalValuePaise' },
              totalUnits: { $sum: '$quantity' },
            },
          },
        ]),
        InventoryBalance.aggregate([
          { $match: { orgId: orgObjId } },
          {
            $lookup: {
              from: 'products',
              localField: 'productId',
              foreignField: '_id',
              as: 'product',
            },
          },
          { $unwind: '$product' },
          { $match: { 'product.orgId': orgObjId } },
          { $match: { $expr: { $lte: ['$quantity', '$product.reorderPoint'] } } },
          { $count: 'count' },
        ]),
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
      ]);

    const invRow = inventoryTotals[0] || { inventoryValuePaise: 0, totalUnits: 0 };
    const lowStockCount = lowStockAgg[0]?.count || 0;
    const supRow = supplierStatsAgg[0] || { totalDeliveries: 0, onTimeDeliveries: 0 };
    const supplierOnTimeRatePct =
      supRow.totalDeliveries > 0
        ? Math.round((supRow.onTimeDeliveries / supRow.totalDeliveries) * 1000) / 10
        : null;

    return {
      inventoryValuePaise: invRow.inventoryValuePaise,
      totalUnits: invRow.totalUnits,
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
