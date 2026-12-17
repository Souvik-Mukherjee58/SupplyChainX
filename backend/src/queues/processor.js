// Purpose: Idempotent job execution and dead-lettering so retries never repeat a committed side effect.
// @ts-check
import { withTransaction } from '../utils/transactions.js';
import { queueRepository } from './repository.js';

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
    const insideTxExisting = await queueRepository.findProcessedJobByKey(idempotencyKey, session);
    if (insideTxExisting) {
      return { deduplicated: true, result: insideTxExisting.result };
    }

    const result = await handler(session);

    await queueRepository.createProcessedJob(
      {
        orgId,
        queueName,
        jobId: String(jobId),
        idempotencyKey,
        status: 'COMPLETED',
        result,
        completedAt: new Date(),
      },
      session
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
      const winner = await queueRepository.findProcessedJobByKey(idempotencyKey);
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
  const existing = await queueRepository.findProcessedJobByKey(idempotencyKey);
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
  const record = await queueRepository.createDeadLetterRecord({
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
    await queueRepository.markOutboxDeadLetter({
      id: outboxEventId,
      errorMessage: errorMessage || 'Unknown error',
    });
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
