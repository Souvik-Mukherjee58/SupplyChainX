// Purpose: Whether a warehouse, product or supplier is still in use (audit A10): stock on hand, an open purchase order, or a requisition in progress. Deleting one in use would strand stock and orders.
// @ts-check
import {
  FINAL_SHIPMENT_STATUSES,
  OPEN_PO_STATUSES,
  OPEN_REQUISITION_STATUSES,
} from '@supplychainx/shared/domain';
import { Shipment } from '../shipments/model.js';
import { scopedOrgFilter } from '../../utils/tenantScope.js';
import { InventoryBalance } from '../inventory/model.js';
import { PurchaseOrder, Requisition } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

/**
 * @param {{ warehouseId?: IdLike, productId?: IdLike, supplierId?: IdLike }} ref
 * @returns {Record<string, unknown>}
 */
function orderMatch(ref) {
  if (ref.warehouseId) return { warehouseId: ref.warehouseId };
  if (ref.productId) return { 'items.productId': ref.productId };
  return { supplierId: ref.supplierId };
}

export const referenceRepository = {
  /**
   * @param {{ orgId: IdLike, warehouseId?: IdLike, productId?: IdLike, supplierId?: IdLike }} params
   * @param {MongoSession | null} [session]
   * @returns {Promise<boolean>}
   */
  async isInUse({ orgId, ...ref }, session = null) {
    const match = orderMatch(ref);
    /** @param {any} query */
    const inSession = (query) => (session ? query.session(session) : query);
    /** @type {any[]} */
    const checks = [
      inSession(
        PurchaseOrder.exists(
          scopedOrgFilter(orgId, { status: { $in: OPEN_PO_STATUSES }, ...match })
        )
      ),
      inSession(
        Requisition.exists(
          scopedOrgFilter(orgId, { status: { $in: OPEN_REQUISITION_STATUSES }, ...match })
        )
      ),
    ];
    if (ref.warehouseId || ref.productId) {
      const stock = ref.warehouseId
        ? { warehouseId: ref.warehouseId }
        : { productId: ref.productId };
      checks.push(
        inSession(
          InventoryBalance.exists(scopedOrgFilter(orgId, { ...stock, quantity: { $gt: 0 } }))
        )
      );
    }
    if (ref.warehouseId || ref.supplierId) {
      // K7: a shipment still on its way keeps its supplier and warehouse, open order or not.
      const party = ref.warehouseId
        ? { warehouseId: ref.warehouseId }
        : { supplierId: ref.supplierId };
      checks.push(
        inSession(
          Shipment.exists(
            scopedOrgFilter(orgId, { ...party, status: { $nin: [...FINAL_SHIPMENT_STATUSES] } })
          )
        )
      );
    }
    // One at a time: operations on one transaction's session must not run concurrently.
    for (const check of checks) {
      if (await check) return true;
    }
    return false;
  },
};
