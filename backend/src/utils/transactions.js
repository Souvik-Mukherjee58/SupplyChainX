// Purpose: Runs a callback in a Mongo transaction (with driver retries) so multi-collection writes are atomic.
// @ts-check
import mongoose from 'mongoose';

/** @typedef {import('../types/common.js').MongoSession} MongoSession */

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isTransientMongoError(err) {
  if (!err || typeof err !== 'object') return false;
  const mongoErr =
    /** @type {{ hasErrorLabel?: (label: string) => boolean, errorLabels?: string[], code?: number, codeName?: string }} */ (
      err
    );
  if (typeof mongoErr.hasErrorLabel === 'function') {
    if (
      mongoErr.hasErrorLabel('TransientTransactionError') ||
      mongoErr.hasErrorLabel('UnknownTransactionCommitResult')
    ) {
      return true;
    }
  }
  const labels = Array.isArray(mongoErr.errorLabels) ? mongoErr.errorLabels : [];
  if (
    labels.includes('TransientTransactionError') ||
    labels.includes('UnknownTransactionCommitResult')
  ) {
    return true;
  }
  return mongoErr.code === 112 || mongoErr.codeName === 'WriteConflict';
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The most time one transaction may take, retries included (H6). The driver's own
 * withTransaction retries transient errors for up to 120 s; during an election that held
 * requests far past any client timeout. Each session gets the remaining budget as its operation
 * timeout (CSOT), which bounds the driver's retries and every command, and no retry starts once
 * the budget is spent. Normal transactions take milliseconds.
 */
export const TRANSACTION_BUDGET_MS = 8000;

/**
 * One attempt: the callback inside the driver's transaction, its value returned.
 * @template T
 * @param {MongoSession} session
 * @param {(session: MongoSession) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function runOnce(session, fn) {
  /** @type {Array<{ value: T }>} */
  const outcomeBox = [];
  await session.withTransaction(async () => {
    outcomeBox[0] = { value: await fn(session) };
  });
  const outcome = outcomeBox[0];
  if (!outcome) throw new Error('Transaction did not complete');
  return outcome.value;
}

/**
 * The delay before another attempt, or -1 when the error is not transient, the retries are
 * spent, or the attempt would start after the budget.
 * @param {{ err: unknown, attempt: number, maxRetries: number, baseDelayMs: number, remainingMs: number }} params
 */
function retryDelayMs({ err, attempt, maxRetries, baseDelayMs, remainingMs }) {
  if (!isTransientMongoError(err) || attempt >= maxRetries) return -1;
  const delay = Math.min(250, baseDelayMs * 2 ** attempt) + Math.floor(Math.random() * baseDelayMs);
  return delay < remainingMs ? delay : -1;
}

/**
 * Runs a MongoDB replica-set transaction with bounded jittered retries on transient errors,
 * within a total time budget.
 * @template T
 * @param {(session: MongoSession) => Promise<T>} fn
 * @param {{ maxRetries?: number, baseDelayMs?: number, budgetMs?: number, startSessionImpl?: (timeoutMs: number) => Promise<MongoSession> }} [options]
 * @returns {Promise<T>}
 */
export async function withTransaction(
  fn,
  {
    maxRetries = 25,
    baseDelayMs = 15,
    budgetMs = TRANSACTION_BUDGET_MS,
    startSessionImpl = (timeoutMs) => mongoose.startSession({ defaultTimeoutMS: timeoutMs }),
  } = {}
) {
  const startedAt = Date.now();
  const remaining = () => budgetMs - (Date.now() - startedAt);
  for (let attempt = 0; ; attempt += 1) {
    const session = await startSessionImpl(Math.max(1, remaining()));
    try {
      return await runOnce(session, fn);
    } catch (err) {
      const delay = retryDelayMs({
        err,
        attempt,
        maxRetries,
        baseDelayMs,
        remainingMs: remaining(),
      });
      if (delay < 0) throw err;
      await waitMs(delay);
    } finally {
      await session.endSession();
    }
  }
}
