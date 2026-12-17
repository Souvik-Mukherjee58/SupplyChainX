// Purpose: Persistence for outbox, processed-job and dead-letter records.
// @ts-check
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from './models.js';
import { scopedOrgFilter } from '../utils/tenantScope.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */

export const queueRepository = {
  /**
   * @param {Array<Record<string, unknown>>} docs
   * @param {MongoSession | null} [session]
   */
  async createOutboxEvents(docs, session = null) {
    const created = await OutboxEvent.create(docs, session ? { session, ordered: true } : {});
    return created.map((doc) => doc.toObject());
  },

  /**
   * @param {{ id: IdLike, orgId?: IdLike | undefined, clearError?: boolean }} params
   * @param {MongoSession | null} [session]
   */
  async markOutboxCompleted({ id, orgId, clearError = false }, session = null) {
    const filter = orgId ? scopedOrgFilter(orgId, { _id: id }) : { _id: id };
    const setFields = {
      status: 'COMPLETED',
      completedAt: new Date(),
      ...(clearError ? { lastError: null } : {}),
    };
    return OutboxEvent.updateOne(filter, { $set: setFields }, session ? { session } : undefined);
  },

  /**
   * @param {{ id: IdLike, errorMessage: string }} params
   */
  async markOutboxDeadLetter({ id, errorMessage }) {
    return OutboxEvent.updateOne(
      { _id: id },
      {
        $set: { status: 'DEAD_LETTER', lastError: errorMessage || 'Unknown error' },
        $inc: { attempts: 1 },
      }
    );
  },

  /**
   * @param {number} limit
   */
  async findPendingOutbox(limit = 25) {
    return OutboxEvent.find({ status: 'PENDING' }).sort({ createdAt: 1 }).limit(limit);
  },

  /**
   * Aggregates that already have an event in flight (DISPATCHED, including while BullMQ
   * retries it) or parked in the dead-letter queue; their later events must wait.
   * @param {string[]} aggregateKeys
   * @returns {Promise<string[]>}
   */
  async findBusyAggregateKeys(aggregateKeys) {
    if (aggregateKeys.length === 0) return [];
    return OutboxEvent.distinct('aggregateKey', {
      aggregateKey: { $in: aggregateKeys },
      status: { $in: ['DISPATCHED', 'DEAD_LETTER'] },
    });
  },

  /**
   * @param {IdLike} id
   */
  async markOutboxDispatched(id) {
    return OutboxEvent.updateOne(
      { _id: id, status: 'PENDING' },
      { $set: { status: 'DISPATCHED', dispatchedAt: new Date() } }
    );
  },

  /**
   * @param {{ id: IdLike, errorMessage: string }} params
   */
  async recordOutboxDispatchFailure({ id, errorMessage }) {
    return OutboxEvent.updateOne(
      { _id: id },
      { $inc: { attempts: 1 }, $set: { lastError: errorMessage } }
    );
  },

  /**
   * @param {string} idempotencyKey
   * @param {MongoSession | null} [session]
   */
  async findProcessedJobByKey(idempotencyKey, session = null) {
    const query = ProcessedJob.findOne({ idempotencyKey });
    if (session) query.session(session);
    return query.lean();
  },

  /**
   * @param {Record<string, unknown>} doc
   * @param {MongoSession | null} [session]
   */
  async createProcessedJob(doc, session = null) {
    const [created] = await ProcessedJob.create([doc], session ? { session } : {});
    if (!created) throw new Error('Failed to create processed job ledger entry');
    return created.toObject();
  },

  /**
   * @param {string} idempotencyKey
   * @param {MongoSession | null} [session]
   */
  async deleteProcessedJobByKey(idempotencyKey, session = null) {
    return ProcessedJob.deleteOne({ idempotencyKey }, session ? { session } : undefined);
  },

  /**
   * @param {Record<string, unknown>} doc
   */
  async createDeadLetterRecord(doc) {
    return DeadLetterRecord.create(doc);
  },

  /**
   * @returns {Promise<{ pendingOutbox: number, oldestPendingCreatedAt: Date | null, pendingDlq: number, replayedDlq: number }>}
   */
  async getInfraMetricsSnapshot() {
    const [pendingOutbox, oldestPending, pendingDlq, replayedDlq] = await Promise.all([
      OutboxEvent.countDocuments({ status: 'PENDING' }),
      OutboxEvent.findOne({ status: 'PENDING' }).sort({ createdAt: 1 }).select('createdAt').lean(),
      DeadLetterRecord.countDocuments({ status: 'PENDING' }),
      DeadLetterRecord.countDocuments({ status: 'REPLAYED' }),
    ]);
    return {
      pendingOutbox,
      oldestPendingCreatedAt: oldestPending?.createdAt ?? null,
      pendingDlq,
      replayedDlq,
    };
  },
};
