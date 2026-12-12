// @ts-check
import mongoose from 'mongoose';
import { ForecastModels } from './model.js';

const { StockMovement, Product } = ForecastModels;

export const forecastRepository = {
  async findProductByIdAndOrg(productId, orgId) {
    return Product.findOne({ _id: productId, orgId }).lean();
  },

  async findDailyIssueHistory({ orgId, productId, warehouseId, days = 90 }) {
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - days);

    const match = {
      orgId: new mongoose.Types.ObjectId(orgId),
      productId: new mongoose.Types.ObjectId(productId),
      type: 'issue',
      createdAt: { $gte: cutoff },
    };
    if (warehouseId) {
      match.warehouseId = new mongoose.Types.ObjectId(warehouseId);
    }

    const rows = await StockMovement.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          quantity: { $sum: { $abs: '$quantityDelta' } },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    return rows.map((r) => ({ date: r._id, quantity: r.quantity }));
  },
};
