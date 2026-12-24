// Purpose: Persistence for dlq; the only layer allowed to touch its Mongoose models, and every query is org-scoped.
// @ts-check
import { scopedByIdFilter, scopedOrgFilter } from '../../utils/tenantScope.js';
import { DeadLetterRecord } from '../../queues/models.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */

export const dlqRepository = {
  /**
   * @param {{ orgId: IdLike, page: number, limit: number, status?: string | undefined, queueName?: string | undefined }} params
   */
  async findPaginated({ orgId, page, limit, status, queueName }) {
    const filter = scopedOrgFilter(orgId, {
      ...(status ? { status } : {}),
      ...(queueName ? { queueName } : {}),
    });

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      DeadLetterRecord.find(filter).sort({ failedAt: -1 }).skip(skip).limit(limit).lean(),
      DeadLetterRecord.countDocuments(filter),
    ]);
    return { items, total };
  },

  /**
   * @param {string} id
   * @param {IdLike} orgId
   * @param {MongoSession | null} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return DeadLetterRecord.findOne(
      scopedByIdFilter(id, orgId),
      null,
      session ? { session } : {}
    ).lean();
  },

  /**
   * Claim a PENDING record for replay in one atomic write (review R8): of concurrent replays
   * exactly one gets the record; the others get null.
   * @param {{ id: IdLike, orgId: IdLike, actorUserId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async claimForReplay({ id, orgId, actorUserId }, session = null) {
    return DeadLetterRecord.findOneAndUpdate(
      { ...scopedByIdFilter(id, orgId), status: 'PENDING' },
      { $set: { status: 'REPLAYED', replayedAt: new Date(), replayedByUserId: actorUserId } },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },

  /**
   * Undo a claim whose replay could not finish, so the record can be replayed again.
   * @param {{ id: IdLike, orgId: IdLike, replayedAt: Date }} params
   */
  async releaseClaim({ id, orgId, replayedAt }) {
    await DeadLetterRecord.updateOne(
      { ...scopedByIdFilter(id, orgId), status: 'REPLAYED', replayedAt },
      { $set: { status: 'PENDING', replayedAt: null, replayedByUserId: null } }
    );
  },
};
