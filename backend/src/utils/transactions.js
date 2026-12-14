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
 * Runs a MongoDB replica-set transaction with bounded jittered retries on transient errors.
 * @template T
 * @param {(session: MongoSession) => Promise<T>} fn
 * @param {{ maxRetries?: number, baseDelayMs?: number, startSessionImpl?: () => Promise<MongoSession> }} [options]
 * @returns {Promise<T>}
 */
export async function withTransaction(
  fn,
  { maxRetries = 25, baseDelayMs = 15, startSessionImpl = () => mongoose.startSession() } = {}
) {
  let attempt = 0;
  while (true) {
    const session = await startSessionImpl();
    try {
      /** @type {Array<{ value: T }>} */
      const outcomeBox = [];
      await session.withTransaction(async () => {
        outcomeBox[0] = { value: await fn(session) };
      });
      const outcome = outcomeBox[0];
      if (!outcome) {
        throw new Error('Transaction did not complete');
      }
      return outcome.value;
    } catch (err) {
      if (isTransientMongoError(err) && attempt < maxRetries) {
        attempt += 1;
        const backoff = Math.min(250, baseDelayMs * 2 ** (attempt - 1));
        const jitter = Math.floor(Math.random() * baseDelayMs);
        await waitMs(backoff + jitter);
        continue;
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }
}
