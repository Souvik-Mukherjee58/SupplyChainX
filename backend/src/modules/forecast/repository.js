// Purpose: Persistence for forecast; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import mongoose from 'mongoose';
import { DateRange } from '../../domain/dateRange.js';
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { ForecastModels } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */

const { StockMovement, Product } = ForecastModels;

export const forecastRepository = {
  /**
   * @param {IdLike} productId
   * @param {IdLike} orgId
   */
  async findProductByIdAndOrg(productId, orgId) {
    return Product.findOne(scopedByIdFilter(productId, orgId)).lean();
  },

  /**
   * @param {{ orgId: IdLike, productId: IdLike, warehouseId?: IdLike | undefined, days?: number }} params
   * @returns {Promise<Array<{ date: string, quantity: number }>>}
   */
  async findDailyIssueHistory({ orgId, productId, warehouseId, days = 90 }) {
    const window = DateRange.trailingDays(days);

    const match = scopedOrgFilter(new mongoose.Types.ObjectId(String(orgId)), {
      productId: new mongoose.Types.ObjectId(String(productId)),
      type: 'issue',
      createdAt: { $gte: window.start },
      ...(warehouseId ? { warehouseId: new mongoose.Types.ObjectId(String(warehouseId)) } : {}),
    });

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
