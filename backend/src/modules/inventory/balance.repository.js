// Purpose: The hot-row writes of a stock movement (J2): lock a balance row first with one atomic write, then write its new values conditionally on that lock.
// @ts-check
import { scopedOrgFilter } from '../../utils/tenantScope.js';
import { Product } from '../products/model.js';
import { Warehouse } from '../warehouses/model.js';
import { InventoryBalance } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const balanceRepository = {
  /**
   * Remove the empty balances of a product or warehouse being deleted (F30). Its stock is zero
   * (a delete with stock is refused), so these rows only made list pages short.
   * @param {{ orgId: IdLike, productId?: IdLike, warehouseId?: IdLike }} ref
   * @param {MongoSession | null} [session]
   */
  async deleteEmptyBalances({ orgId, productId, warehouseId }, session) {
    const owner = productId ? { productId } : { warehouseId };
    return InventoryBalance.deleteMany(
      scopedOrgFilter(orgId, { ...owner, quantity: 0 }),
      session ? { session } : {}
    );
  },

  /**
   * The quantity on hand now, or null when the row does not exist (audit-1 F4: a low-stock
   * event's balance can be days old by the time a retry or DLQ replay handles it).
   * @param {{ orgId: IdLike, productId: IdLike, warehouseId: IdLike }} keys
   * @param {MongoSession | null} [session]
   * @returns {Promise<number | null>}
   */
  async findQuantity({ orgId, productId, warehouseId }, session) {
    const query = InventoryBalance.findOne({ orgId, productId, warehouseId }, { quantity: 1 });
    if (session) query.session(session);
    const doc = await query.lean();
    return doc ? doc.quantity : null;
  },

  /**
   * @param {{ orgId: IdLike, productId: IdLike, warehouseId: IdLike }} keys
   * @param {MongoSession | null} [session]
   */
  async findOrCreateBalance({ orgId, productId, warehouseId }, session) {
    // J2: a single atomic write that takes the row's write lock (the revision always changes) and
    // returns its current state. Called first in a movement's transaction, its snapshot is never
    // older than the last commit to the row: a concurrent movement conflicts at once and retries,
    // instead of finding out at its last write after doing all its other work.
    const balance = await InventoryBalance.findOneAndUpdate(
      { orgId, productId, warehouseId },
      {
        $inc: { revision: 1 },
        $setOnInsert: { quantity: 0, totalValuePaise: 0, avgCostPaise: 0 },
      },
      { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) }
    );
    // G10: a new stock position (revision 1) also writes its product and warehouse, so a delete
    // of either running at the same time conflicts with this movement instead of committing
    // beside it. Only first movements pay for it; the hot path is unchanged.
    if (balance.revision === 1) {
      const opts = session ? { session } : {};
      await Product.updateOne({ _id: productId, orgId }, { $inc: { movementGuard: 1 } }, opts);
      await Warehouse.updateOne({ _id: warehouseId, orgId }, { $inc: { movementGuard: 1 } }, opts);
    }
    return balance;
  },

  /**
   * Write a locked balance's new values, conditional on the revision its lock wrote. The row is
   * locked by this transaction, so a miss is a bug (an unlocked write), never a lost update.
   * A negative new quantity is refused by the schema's `min: 0` (update validators run), after
   * the movement's INSUFFICIENT_STOCK check has already refused it with a clear error (L5).
   * @param {import('mongoose').Document & { _id: import('mongoose').Types.ObjectId, orgId: import('mongoose').Types.ObjectId, revision: number, quantity: number, totalValuePaise: number, avgCostPaise: number }} balanceDoc
   * @param {MongoSession | null} [session]
   */
  async saveBalance(balanceDoc, session) {
    const res = await InventoryBalance.updateOne(
      {
        _id: balanceDoc._id,
        orgId: balanceDoc.orgId,
        revision: balanceDoc.revision,
      },
      {
        $set: {
          quantity: balanceDoc.quantity,
          totalValuePaise: balanceDoc.totalValuePaise,
          avgCostPaise: balanceDoc.avgCostPaise,
        },
      },
      { runValidators: true, ...(session ? { session } : {}) }
    );
    if (res.matchedCount !== 1) {
      throw new Error('Balance write did not match the row this transaction locked');
    }
  },
};
