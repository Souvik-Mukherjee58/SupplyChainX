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
   * @param {{ id: string, orgId: IdLike, actorUserId: IdLike }} params
   * @param {MongoSession | null} [session]
   */
  async markReplayed({ id, orgId, actorUserId }, session = null) {
    return DeadLetterRecord.findOneAndUpdate(
      scopedByIdFilter(id, orgId),
      {
        $set: {
          status: 'REPLAYED',
          replayedAt: new Date(),
          replayedByUserId: actorUserId,
        },
      },
      { returnDocument: 'after', ...(session ? { session } : {}) }
    ).lean();
  },
};
