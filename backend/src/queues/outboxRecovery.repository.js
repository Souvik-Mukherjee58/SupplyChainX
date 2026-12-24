// Purpose: Persistence for recovering outbox events stuck as DISPATCHED (audit A3): a job lost or failed without a dead-letter record leaves its event DISPATCHED, which blocks its aggregate.
// @ts-check
import { OutboxEvent } from './models.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */

export const outboxRecoveryRepository = {
  /**
   * DISPATCHED events dispatched before `olderThan`, oldest first, at most `limit`. Across orgs:
   * the relay is shared. Backed by the { status, createdAt } index prefix.
   * @param {{ olderThan: Date, limit: number }} params
   */
  async findStaleDispatched({ olderThan, limit }) {
    return OutboxEvent.find({ status: 'DISPATCHED', dispatchedAt: { $lt: olderThan } })
      .sort({ dispatchedAt: 1 })
      .limit(limit)
      .lean();
  },

  /**
   * Back to PENDING, only if still DISPATCHED (a completion in between wins).
   * @param {{ id: IdLike, orgId: IdLike }} params
   * @returns {Promise<boolean>} whether it was reset
   */
  async resetToPending({ id, orgId }) {
    const res = await OutboxEvent.updateOne(
      { _id: id, orgId, status: 'DISPATCHED' },
      { $set: { status: 'PENDING', dispatchedAt: null, lastError: 'Reclaimed: no live job' } }
    );
    return res.modifiedCount === 1;
  },
};
