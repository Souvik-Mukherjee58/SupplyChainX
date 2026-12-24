// Purpose: Persistence for outbox, processed-job and dead-letter records.
// @ts-check
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from './models.js';
import { scopedOrgFilter } from '../utils/tenantScope.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */

/**
 * The relay's queries, exposed so their plans can be checked with explain() (P5, G4).
 * All are backed by the index { status: 1, orgId: 1, createdAt: 1, _id: 1 }.
 */
export const dispatchableQueries = {
  /**
   * Each tenant with PENDING events and its oldest one, oldest first, at most `limit` tenants.
   * @param {number} limit
   */
  tenantHeads(limit) {
    return OutboxEvent.aggregate([
      { $match: { status: 'PENDING' } },
      { $sort: { status: 1, orgId: 1, createdAt: 1 } },
      { $group: { _id: '$orgId', oldest: { $first: '$createdAt' } } },
      { $sort: { oldest: 1, _id: 1 } },
      { $limit: limit },
    ]);
  },

  /**
   * Aggregates with work in flight (DISPATCHED) or parked (DEAD_LETTER), for these tenants only
   * (G4): the round's cost follows the tenants it serves, not every tenant's history. Aggregate
   * keys embed the org, so other tenants' busy keys never match these tenants' events.
   * @param {import('mongoose').Types.ObjectId[]} orgIds
   */
  busyAggregates(orgIds) {
    return (
      OutboxEvent.find({
        status: { $in: ['DISPATCHED', 'DEAD_LETTER'] },
        orgId: { $in: orgIds },
        aggregateKey: { $ne: null },
      })
        // No hint: `distinct` accepts one only from MongoDB 7.1, and production runs 7.0. The
        // { status, orgId, ... } index serves the status and org bounds without it.
        .distinct('aggregateKey')
    );
  },

  /**
   * One tenant's oldest PENDING events outside busy aggregates, at most `limit`.
   * @param {IdLike} orgId
   * @param {Array<string | null>} busy
   * @param {number} limit
   */
  tenantEvents(orgId, busy, limit) {
    return OutboxEvent.find({ status: 'PENDING', orgId, aggregateKey: { $nin: busy } })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit)
      .hint({ status: 1, orgId: 1, createdAt: 1, _id: 1 })
      .lean();
  },
};

/**
 * The oldest event of each aggregate (unkeyed events stand alone), in the order given.
 * @template {{ _id: unknown, aggregateKey?: string | null }} E
 * @param {E[]} events sorted oldest first
 * @returns {E[]}
 */
function oldestPerAggregate(events) {
  const seen = new Set();
  return events.filter((e) => {
    const key = e.aggregateKey ?? `id:${String(e._id)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Round-robin: the first event of each tenant, then the second, and so on, up to `limit`.
 * @template E
 * @param {E[][]} lists
 * @param {number} limit
 * @returns {E[]}
 */
function interleave(lists, limit) {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  /** @type {E[]} */
  const out = [];
  for (let round = 0; round < longest; round += 1) {
    for (const list of lists) {
      const item = list[round];
      if (item !== undefined) out.push(item);
    }
  }
  return out.slice(0, limit);
}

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
    // Never over a COMPLETED event: its work committed (A12).
    return OutboxEvent.updateOne(
      { _id: id, status: { $ne: 'COMPLETED' } },
      {
        $set: { status: 'DEAD_LETTER', lastError: errorMessage || 'Unknown error' },
        $inc: { attempts: 1 },
      }
    );
  },

  /**
   * The events the relay may dispatch now: per tenant, the oldest PENDING event of each aggregate
   * that has nothing in flight (DISPATCHED) or dead-lettered, plus unkeyed events. Tenants are
   * served round-robin, oldest head first, so one tenant's backlog cannot hold back another's
   * (a page used to be the globally oldest events). Each query is index-backed and bounded by the
   * page size, not by the backlog (backend/tests/integration/outbox-fairness.test.js).
   * @param {number} [limit]
   */
  async findDispatchableOutbox(limit = 25) {
    const heads = await dispatchableQueries.tenantHeads(limit);
    if (heads.length === 0) return [];
    const busy = await dispatchableQueries.busyAggregates(heads.map((head) => head._id));
    const perTenant = await Promise.all(
      heads.map((head) =>
        dispatchableQueries
          .tenantEvents(head._id, busy, limit)
          .then((events) => oldestPerAggregate(events))
      )
    );
    return interleave(perTenant, limit);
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
   * Record that a processed job's after-commit side effect succeeded (B2).
   * @param {{ idempotencyKey: string, orgId: IdLike | null }} params
   */
  async markPostCommitDone({ idempotencyKey, orgId }) {
    await ProcessedJob.updateOne(
      { idempotencyKey, orgId: orgId ?? null, postCommit: 'PENDING' },
      { $set: { postCommit: 'DONE' } }
    );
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
