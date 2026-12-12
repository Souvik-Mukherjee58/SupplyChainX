// @ts-check
import { withTransaction } from '../utils/transactions.js';
import { DeadLetterRecord, OutboxEvent, ProcessedJob } from './models.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */

/**
 * Executes a background job inside a MongoDB transaction with an idempotency ledger.
 * If the worker is killed before commit, MongoDB rolls back both side effects and ledger.
 * If killed after commit (before BullMQ ack), replay hits the existing ProcessedJob and no-ops.
 * @template T
 * @param {{
 *   orgId: IdLike | null,
 *   queueName: string,
 *   jobId: string | number | undefined,
 *   idempotencyKey: string,
 *   handler: (session: MongoSession) => Promise<T>,
 *   onBeforeCommitHook?: ((ctx: { result: T, session: MongoSession }) => Promise<void>) | null | undefined
 * }} params
 * @returns {Promise<{ deduplicated: boolean, result: T | unknown }>}
 */
async function executeTransactionAttempt({
  orgId,
  queueName,
  jobId,
  idempotencyKey,
  handler,
  onBeforeCommitHook,
}) {
  return withTransaction(async (session) => {
    const insideTxExisting = await ProcessedJob.findOne({ idempotencyKey }).session(session).lean();
    if (insideTxExisting) {
      return { deduplicated: true, result: insideTxExisting.result };
    }

    const result = await handler(session);

    await ProcessedJob.create(
      [
        {
          orgId,
          queueName,
          jobId: String(jobId),
          idempotencyKey,
          status: 'COMPLETED',
          result,
          completedAt: new Date(),
        },
      ],
      { session }
    );

    if (typeof onBeforeCommitHook === 'function') {
      await onBeforeCommitHook({ result, session });
    }

    return { deduplicated: false, result };
  });
}

/**
 * @template T
 * @param {string} idempotencyKey
 * @param {{
 *   orgId: IdLike | null,
 *   queueName: string,
 *   jobId: string | number | undefined,
 *   handler: (session: MongoSession) => Promise<T>,
 *   onBeforeCommitHook?: ((ctx: { result: T, session: MongoSession }) => Promise<void>) | null | undefined
 * }} attemptParams
 * @returns {Promise<{ deduplicated: boolean, result: T | unknown }>}
 */
async function runWithDuplicateRecovery(idempotencyKey, attemptParams) {
  try {
    return await executeTransactionAttempt({ idempotencyKey, ...attemptParams });
  } catch (err) {
    const mongoErr = /** @type {{ code?: number }} */ (err);
    if (mongoErr?.code === 11000) {
      const winner = await ProcessedJob.findOne({ idempotencyKey }).lean();
      if (winner) return { deduplicated: true, result: winner.result };
    }
    throw err;
  }
}

/**
 * @template T
 * @param {{
 *   orgId?: IdLike | null | undefined,
 *   queueName: string,
 *   jobId: string | number | undefined,
 *   idempotencyKey: string,
 *   handler: (session: MongoSession) => Promise<T>,
 *   onBeforeCommitHook?: ((ctx: { result: T, session: MongoSession }) => Promise<void>) | null | undefined,
 *   onAfterCommitHook?: ((ctx: { result: T | unknown }) => Promise<void>) | null | undefined
 * }} params
 * @returns {Promise<{ deduplicated: boolean, result: T | unknown }>}
 */
export async function executeIdempotently({
  orgId = null,
  queueName,
  jobId,
  idempotencyKey,
  handler,
  onBeforeCommitHook = null,
  onAfterCommitHook = null,
}) {
  const existing = await ProcessedJob.findOne({ idempotencyKey }).lean();
  if (existing) {
    return { deduplicated: true, result: existing.result };
  }

  const outcome = await runWithDuplicateRecovery(idempotencyKey, {
    orgId,
    queueName,
    jobId,
    handler,
    onBeforeCommitHook,
  });

  if (!outcome.deduplicated && typeof onAfterCommitHook === 'function') {
    await onAfterCommitHook({ result: outcome.result });
  }

  return outcome;
}

/**
 * @param {{
 *   orgId?: IdLike | null | undefined,
 *   queueName: string,
 *   jobName: string,
 *   jobId: string | number | undefined,
 *   idempotencyKey: string,
 *   payload: unknown,
 *   attemptsMade: number,
 *   errorMessage?: string | undefined,
 *   dlqQueue?: WorkflowQueueLike | null | undefined,
 *   outboxEventId?: IdLike | null | undefined
 * }} params
 */
export async function recordDeadLetter({
  orgId = null,
  queueName,
  jobName,
  jobId,
  idempotencyKey,
  payload,
  attemptsMade,
  errorMessage,
  dlqQueue = null,
  outboxEventId = null,
}) {
  const record = await DeadLetterRecord.create({
    orgId,
    queueName,
    jobName,
    jobId: String(jobId),
    idempotencyKey,
    payload,
    attemptsMade,
    errorMessage: errorMessage || 'Unknown error',
    failedAt: new Date(),
  });

  if (outboxEventId) {
    await OutboxEvent.updateOne(
      { _id: outboxEventId },
      {
        $set: {
          status: 'DEAD_LETTER',
          lastError: errorMessage || 'Unknown error',
        },
        $inc: { attempts: 1 },
      }
    );
  }

  if (dlqQueue) {
    await dlqQueue.add(
      `dlq:${jobName}`,
      {
        originalQueue: queueName,
        originalJobId: String(jobId),
        idempotencyKey,
        payload,
        errorMessage,
        attemptsMade,
        deadLetterRecordId: record._id.toString(),
      },
      {
        jobId: `dlq-${queueName}-${jobId}`,
      }
    );
  }

  return record;
}

/**
 * @param {{ queue: WorkflowQueueLike, limit?: number, logger?: LoggerLike | null | undefined }} params
 * @returns {Promise<number>}
 */
export async function dispatchOutboxEvents({ queue, limit = 25, logger = null }) {
  const pending = await OutboxEvent.find({ status: 'PENDING' }).sort({ createdAt: 1 }).limit(limit);

  let dispatched = 0;
  for (const event of pending) {
    const safeJobId = `${event.orgId.toString()}_${event.eventKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const eventPayload = /** @type {{ requestId?: string | null }} */ (event.payload ?? {});
    try {
      await queue.add(
        event.eventType,
        {
          outboxEventId: event._id.toString(),
          orgId: event.orgId.toString(),
          eventType: event.eventType,
          eventKey: event.eventKey,
          requestId: event.requestId || eventPayload.requestId || null,
          payload: event.payload,
        },
        {
          jobId: safeJobId,
        }
      );

      await OutboxEvent.updateOne(
        { _id: event._id, status: 'PENDING' },
        {
          $set: {
            status: 'DISPATCHED',
            dispatchedAt: new Date(),
          },
        }
      );
      dispatched += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await OutboxEvent.updateOne(
        { _id: event._id },
        {
          $inc: { attempts: 1 },
          $set: { lastError: msg },
        }
      );
      if (logger) {
        logger.warn({ err: msg, outboxEventId: event._id }, 'Outbox dispatch failed');
      }
    }
  }

  return dispatched;
}
