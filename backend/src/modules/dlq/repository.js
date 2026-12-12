// @ts-check
import { DeadLetterRecord } from '../../queues/models.js';

export const dlqRepository = {
  /**
   * @param {{ orgId: string, page: number, limit: number, status?: string, queueName?: string }} params
   */
  async findPaginated({ orgId, page, limit, status, queueName }) {
    const filter = { orgId };
    if (status) filter.status = status;
    if (queueName) filter.queueName = queueName;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      DeadLetterRecord.find(filter).sort({ failedAt: -1 }).skip(skip).limit(limit).lean(),
      DeadLetterRecord.countDocuments(filter),
    ]);
    return { items, total };
  },

  /**
   * @param {string} id
   * @param {string} orgId
   * @param {any} [session]
   */
  async findByIdAndOrg(id, orgId, session = null) {
    return DeadLetterRecord.findOne({ _id: id, orgId }, null, session ? { session } : {}).lean();
  },

  /**
   * @param {{ id: string, orgId: string, actorUserId: string }} params
   * @param {any} [session]
   */
  async markReplayed({ id, orgId, actorUserId }, session = null) {
    return DeadLetterRecord.findOneAndUpdate(
      { _id: id, orgId },
      {
        $set: {
          status: 'REPLAYED',
          replayedAt: new Date(),
          replayedByUserId: actorUserId,
        },
      },
      { returnDocument: 'after', session }
    ).lean();
  },
};
