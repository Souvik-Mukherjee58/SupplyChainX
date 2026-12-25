// Purpose: The write a new shipment makes on its purchase order (audit-4 K1, K2): conditional on the order still taking shipments, so it conflicts with a concurrent cancel, close or full receipt instead of slipping past it.
// @ts-check
import { OPEN_PO_STATUSES } from '@supplychainx/shared/domain';
import { PurchaseOrder } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const shipmentGuardRepository = {
  /**
   * Record a new shipment on its order, if the order is still OPEN or PARTIALLY_RECEIVED.
   * Returns false when it no longer is (it was cancelled, closed or received meanwhile).
   * @param {{ id: IdLike, orgId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async claimForShipment({ id, orgId }, session = null) {
    const res = await PurchaseOrder.updateOne(
      { _id: id, orgId, status: { $in: [...OPEN_PO_STATUSES] } },
      { $inc: { shipmentGuard: 1 } },
      session ? { session } : {}
    );
    return res.modifiedCount === 1;
  },
};
