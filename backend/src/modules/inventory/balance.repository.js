// Purpose: The hot-row writes of a stock movement (J2): lock a balance row first with one atomic write, then write its new values conditionally on that lock.
// @ts-check
import { InventoryBalance } from './model.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const balanceRepository = {
  /**
   * @param {{ orgId: IdLike, productId: IdLike, warehouseId: IdLike }} keys
   * @param {MongoSession | null} [session]
   */
  async findOrCreateBalance({ orgId, productId, warehouseId }, session) {
    // J2: a single atomic write that takes the row's write lock (the revision always changes) and
    // returns its current state. Called first in a movement's transaction, its snapshot is never
    // older than the last commit to the row: a concurrent movement conflicts at once and retries,
    // instead of finding out at its last write after doing all its other work.
    return InventoryBalance.findOneAndUpdate(
      { orgId, productId, warehouseId },
      {
        $inc: { revision: 1 },
        $setOnInsert: { quantity: 0, totalValuePaise: 0, avgCostPaise: 0 },
      },
      { upsert: true, returnDocument: 'after', ...(session ? { session } : {}) }
    );
  },

  /**
   * Write a locked balance's new values: conditional on the revision its lock wrote, and on
   * the stock never going negative. The row is locked by this transaction, so a miss is a bug
   * (an unlocked write), never a lost update.
   * @param {import('mongoose').Document & { _id: import('mongoose').Types.ObjectId, orgId: import('mongoose').Types.ObjectId, revision: number, quantity: number, totalValuePaise: number, avgCostPaise: number }} balanceDoc
   * @param {MongoSession | null} [session]
   */
  async saveBalance(balanceDoc, session) {
    const res = await InventoryBalance.updateOne(
      {
        _id: balanceDoc._id,
        orgId: balanceDoc.orgId,
        revision: balanceDoc.revision,
        quantity: { $gte: 0 },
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
