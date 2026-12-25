// Purpose: The write a new or cancelled shipment makes on its purchase order (audit-4 K1, K2; overnight-5 R1): conditional on the order still taking shipments, so it conflicts with a concurrent cancel, close or full receipt instead of slipping past it.
// @ts-check
import { OPEN_PO_STATUSES } from '@supplychainx/shared/domain';
import { PurchaseOrder } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const shipmentGuardRepository = {
  /**
   * Record a new or cancelled shipment on its order, if the order is still OPEN or PARTIALLY_RECEIVED.
   * Inside the shipment's transaction, a concurrent cancel, close or full receipt of the order
   * surfaces as a write conflict: the transaction retries, re-reads the order and refuses the
   * shipment there (P1). `false` means the order had already left those statuses when this
   * transaction read it. It must run in a transaction: alone, it would guard nothing.
   * @param {{ id: IdLike, orgId: IdLike }} params
   * @param {MongoSession} session
   */
  async claimForShipment({ id, orgId }, session) {
    if (!session) throw new Error('claimForShipment must run in the shipment transaction');
    const res = await PurchaseOrder.updateOne(
      { _id: id, orgId, status: { $in: [...OPEN_PO_STATUSES] } },
      { $inc: { shipmentGuard: 1 } },
      { session }
    );
    return res.modifiedCount === 1;
  },
};
