// Purpose: How much of a product is already on its way to a warehouse (open POs and approved requisitions), so automatic reorders do not order it twice.
// @ts-check
import mongoose from 'mongoose';
import { PurchaseOrder, Requisition } from './model.js';
import { OPEN_PO_STATUSES } from '@supplychainx/shared/domain';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const onOrderRepository = {
  /**
   * Quantity of a product already coming to a warehouse: what open purchase orders still have to
   * deliver, plus approved requisitions not yet turned into a purchase order.
   * @param {{ orgId: IdLike, warehouseId: IdLike, productId: IdLike }} params
   * @param {MongoSession | null} [session]
   * @returns {Promise<number>}
   */
  async sumQuantityOnOrder({ orgId, warehouseId, productId }, session = null) {
    const org = new mongoose.Types.ObjectId(String(orgId));
    const warehouse = new mongoose.Types.ObjectId(String(warehouseId));
    const product = new mongoose.Types.ObjectId(String(productId));
    const opts = session ? { session } : {};
    // F23: one operation at a time on a session (the driver does not support concurrent ones).
    const poRows = await PurchaseOrder.aggregate(
      [
        {
          $match: {
            orgId: org,
            warehouseId: warehouse,
            status: { $in: [...OPEN_PO_STATUSES] },
          },
        },
        { $unwind: '$items' },
        { $match: { 'items.productId': product } },
        {
          $group: {
            _id: null,
            qty: { $sum: { $subtract: ['$items.orderedQty', '$items.receivedQty'] } },
          },
        },
      ],
      opts
    );
    const reqRows = await Requisition.aggregate(
      [
        { $match: { orgId: org, warehouseId: warehouse, status: 'APPROVED' } },
        { $unwind: '$items' },
        { $match: { 'items.productId': product } },
        { $group: { _id: null, qty: { $sum: '$items.quantity' } } },
      ],
      opts
    );
    return Math.max(0, (poRows[0]?.qty ?? 0) + (reqRows[0]?.qty ?? 0));
  },
};
