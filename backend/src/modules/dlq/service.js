// Purpose: Business rules for dlq; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { AppError } from '../../utils/envelope.js';
import { DependencyError } from '../../utils/errors.js';
import { withTransaction } from '../../utils/transactions.js';
import { buildPaginationMeta } from '../../utils/pagination.js';
import { queueRepository } from '../../queues/repository.js';
import { auditService } from '../audit/service.js';
import { prepareAnomalyCheck, processAnomalyCheck } from '../../workflows/anomalyWorkflow.js';
import {
  toAnomalyCheckEventPayload,
  toLowStockEventPayload,
} from '../../workflows/eventPayloads.js';
import { prepareLowStockReorder, processLowStockReorder } from '../../workflows/reorderWorkflow.js';
import { dlqRepository } from './repository.js';
import { publishReplayedNotification, replayPublishStep } from './publishReplay.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../../types/common.js').UserRole} UserRole */
/** @typedef {import('../../types/requests.js').ListDlqQuery} ListDlqQuery */

/** @param {{ payload?: unknown }} record */
function recordPayloads(record) {
  const rawRecord =
    typeof record.payload === 'object' && record.payload !== null ? record.payload : {};
  const nestedPayload = 'payload' in rawRecord ? rawRecord.payload : rawRecord;
  return { rawRecord, nestedPayload };
}

/**
 * An ML failure while preparing a replay, answered like the other ML endpoints (audit-1 F14):
 * 503 ML_SERVICE_UNAVAILABLE when ML is down or failing (retry later), 502 ML_SERVICE_ERROR
 * when it rejected the request. The record stays pending either way.
 * @param {unknown} err
 * @returns {never}
 */
function asReplayMlError(err) {
  if (err instanceof AppError) throw err;
  const rejected = err instanceof DependencyError && !err.retryable;
  const mapped = rejected
    ? new AppError(502, 'ML_SERVICE_ERROR', 'ML service rejected the replay')
    : new AppError(503, 'ML_SERVICE_UNAVAILABLE', 'ML service is unavailable; retry later');
  mapped.cause = err;
  throw mapped;
}

/**
 * Before the replay transaction (B2): the ML calls a replay needs, so none happen inside it.
 * @param {{ record: { jobName: string, payload?: unknown }, config: AppConfig, fetchImpl: FetchFn }} params
 */
async function prepareDlqReplay({ record, config, fetchImpl }) {
  const { nestedPayload } = recordPayloads(record);
  if (record.jobName === 'inventory.low_stock') {
    return prepareLowStockReorder({
      payload: toLowStockEventPayload(nestedPayload),
      config,
      fetchImpl,
    });
  }
  if (record.jobName === 'inventory.anomaly_check') {
    return prepareAnomalyCheck({
      payload: toAnomalyCheckEventPayload(nestedPayload),
      config,
      fetchImpl,
    });
  }
  return null;
}

/**
 * @param {{
 *   record: { jobName: string, idempotencyKey: string, payload?: unknown },
 *   orgId: IdLike,
 *   prepared: unknown,
 *   config: AppConfig,
 *   session: MongoSession
 * }} params
 * @returns {Promise<Record<string, unknown>>}
 */
async function executeDlqReplayJob({ record, orgId, prepared, config, session }) {
  const { rawRecord, nestedPayload } = recordPayloads(record);
  /** @type {Record<string, unknown>} */
  let replayOutcome = { replayedJobName: record.jobName };
  if (record.jobName === 'inventory.low_stock') {
    replayOutcome = await processLowStockReorder({
      payload: toLowStockEventPayload(nestedPayload),
      eventKey: record.idempotencyKey,
      prepared: /** @type {import('../../workflows/reorderWorkflow.js').PreparedReorder | null} */ (
        prepared
      ),
      config,
      session,
    });
  } else if (record.jobName === 'inventory.anomaly_check') {
    replayOutcome = await processAnomalyCheck({
      payload: toAnomalyCheckEventPayload(nestedPayload),
      prepared:
        /** @type {import('../../workflows/anomalyWorkflow.js').PreparedAnomalyCheck | null} */ (
          prepared
        ),
      session,
    });
  }

  if ('outboxEventId' in rawRecord && rawRecord.outboxEventId) {
    await queueRepository.markOutboxCompleted(
      { id: String(rawRecord.outboxEventId), orgId, clearError: true },
      session
    );
  }
  return replayOutcome;
}

/**
 * @param {{
 *   orgId: IdLike,
 *   id: string,
 *   actorUserId: IdLike,
 *   actorRole: UserRole,
 *   requestId?: string | null | undefined,
 *   config: AppConfig,
 *   fetchImpl: FetchFn
 * }} params
 */
async function replayDlqRecordInTx({
  orgId,
  id,
  actorUserId,
  actorRole,
  requestId,
  config,
  fetchImpl,
}) {
  // Read the record outside the transaction only to make the replay's ML calls there (B2); the
  // transaction reads it again and checks its status before writing anything.
  const snapshot = await dlqRepository.findByIdAndOrg(id, orgId);
  if (!snapshot) throw new AppError(404, 'NOT_FOUND', 'Dead-letter record not found');
  const prepared =
    snapshot.status === 'REPLAYED'
      ? null
      : await prepareDlqReplay({ record: snapshot, config, fetchImpl }).catch(asReplayMlError);
  return withTransaction(async (session) => {
    const record = await dlqRepository.findByIdAndOrg(id, orgId, session);
    if (!record) throw new AppError(404, 'NOT_FOUND', 'Dead-letter record not found');
    if (record.status === 'REPLAYED') {
      throw new AppError(409, 'ALREADY_REPLAYED', 'Dead-letter job has already been replayed');
    }

    await queueRepository.deleteProcessedJobByKey(record.idempotencyKey, session);
    const replayOutcome = await executeDlqReplayJob({
      record,
      orgId,
      prepared,
      config,
      session,
    });
    // Conditional on PENDING (review R8): a concurrent replay that got here first wins.
    const updated = await dlqRepository.claimForReplay({ id, orgId, actorUserId }, session);
    if (!updated) {
      throw new AppError(409, 'ALREADY_REPLAYED', 'Dead-letter job has already been replayed');
    }

    await auditService.record(
      {
        orgId,
        actorUserId,
        actorRole,
        action: 'dlq.replay',
        resource: 'dlq',
        resourceId: updated._id,
        details: {
          jobName: record.jobName,
          jobId: record.jobId,
          idempotencyKey: record.idempotencyKey,
        },
        requestId,
      },
      session
    );
    return { record: updated, outcome: replayOutcome };
  });
}

/**
 * @param {AppConfig} config
 * @param {{ fetchImpl?: FetchFn | undefined, redisPublisher?: RedisClientLike | null }} [deps]
 */
export function createDlqService(
  config,
  { fetchImpl = globalThis.fetch, redisPublisher = null } = {}
) {
  return {
    /** @param {ListDlqQuery & { orgId: IdLike }} params */
    async list({ orgId, page, limit, status, queueName }) {
      const { items, total } = await dlqRepository.findPaginated({
        orgId,
        page,
        limit,
        status,
        queueName,
      });
      return { items, meta: buildPaginationMeta({ page, limit, total }) };
    },

    /** @param {{ orgId: IdLike, id: string }} params */
    async getById({ orgId, id }) {
      const record = await dlqRepository.findByIdAndOrg(id, orgId);
      if (!record) throw new AppError(404, 'NOT_FOUND', 'Dead-letter record not found');
      return record;
    },

    /** @param {{ orgId: IdLike, id: string, actorUserId: IdLike, actorRole: UserRole, requestId?: string | null | undefined }} params */
    async replay({ orgId, id, actorUserId, actorRole, requestId }) {
      const record = await dlqRepository.findByIdAndOrg(id, orgId);
      const publishOnly = record?.failedStep === 'post_commit' || record?.failedStep === 'none';
      if (record && publishOnly && record.status !== 'REPLAYED') {
        return replayPublishStep({
          record,
          orgId,
          actorUserId,
          actorRole,
          requestId,
          redisPublisher,
        });
      }
      const replayed = await replayDlqRecordInTx({
        orgId,
        id,
        actorUserId,
        actorRole,
        requestId,
        config,
        fetchImpl,
      });
      // F34: after commit, like the worker's after-commit step.
      await publishReplayedNotification(redisPublisher, replayed.outcome);
      return replayed;
    },
  };
}
