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
 * The transaction holds database work only: external calls happen in `prepare` before it, and
 * publishing in the after-commit hook (B2), so a transient retry of the transaction repeats
 * neither.
 * @template T
 * @param {{
 *   orgId: IdLike | null,
 *   queueName: string,
 *   jobId: string | number | undefined,
 *   idempotencyKey: string,
 *   handler: (session: MongoSession, prepared: unknown) => Promise<T>,
 *   prepared: unknown,
 *   hasPostCommit: boolean,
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
  prepared,
  hasPostCommit,
  onBeforeCommitHook,
}) {
  return withTransaction(async (session) => {
    const insideTxExisting = await queueRepository.findProcessedJobByKey(idempotencyKey, session);
    if (insideTxExisting) {
      return { deduplicated: true, result: insideTxExisting.result };
    }

    const result = await handler(session, prepared);

    await queueRepository.createProcessedJob(
      {
        orgId,
        queueName,
        jobId: String(jobId),
        idempotencyKey,
        status: 'COMPLETED',
        result,
        completedAt: new Date(),
        postCommit: hasPostCommit ? 'PENDING' : null,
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
 * @param {Omit<Parameters<typeof executeTransactionAttempt<T>>[0], 'idempotencyKey'>} attemptParams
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
 * Run the after-commit side effect and record it done. If it throws, the ledger stays PENDING
 * and the caller fails the job, so the redelivery retries just this step.
 * @param {{
 *   idempotencyKey: string,
 *   orgId: IdLike | null,
 *   result: unknown,
 *   onAfterCommitHook: (ctx: { result: unknown }) => Promise<void>
 * }} params
 */
async function runPostCommit({ idempotencyKey, orgId, result, onAfterCommitHook }) {
  await onAfterCommitHook({ result });
  await queueRepository.markPostCommitDone({ idempotencyKey, orgId });
}

/**
 * A job already in the ledger is not run again. If it committed but its after-commit step failed
 * or never ran (a crash), only that step is retried.
 * @param {{
 *   existing: { result?: unknown, postCommit?: string | null },
 *   idempotencyKey: string,
 *   orgId: IdLike | null,
 *   onAfterCommitHook: ((ctx: { result: unknown }) => Promise<void>) | null
 * }} params
 */
async function replayFromLedger({ existing, idempotencyKey, orgId, onAfterCommitHook }) {
  if (existing.postCommit === 'PENDING' && onAfterCommitHook) {
    await runPostCommit({ idempotencyKey, orgId, result: existing.result, onAfterCommitHook });
  }
  return { deduplicated: true, result: existing.result };
}

/**
 * @template T
 * @param {{
 *   orgId?: IdLike | null | undefined,
 *   queueName: string,
 *   jobId: string | number | undefined,
 *   idempotencyKey: string,
 *   handler: (session: MongoSession, prepared: unknown) => Promise<T>,
 *   prepare?: (() => Promise<unknown>) | null | undefined,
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
  prepare = null,
  onBeforeCommitHook = null,
  onAfterCommitHook = null,
}) {
  const existing = await queueRepository.findProcessedJobByKey(idempotencyKey);
  if (existing) {
    return replayFromLedger({ existing, idempotencyKey, orgId, onAfterCommitHook });
  }

  // External calls (ML) happen once, before the transaction, never inside it.
  const prepared = prepare ? await prepare() : undefined;
  const hasPostCommit = Boolean(onAfterCommitHook);
  const outcome = await runWithDuplicateRecovery(idempotencyKey, {
    orgId,
    queueName,
    jobId,
    handler,
    prepared,
    hasPostCommit,
    onBeforeCommitHook,
  });

  if (!outcome.deduplicated && onAfterCommitHook) {
    await runPostCommit({ idempotencyKey, orgId, result: outcome.result, onAfterCommitHook });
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
