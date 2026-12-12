// @ts-check
import mongoose from 'mongoose';

function isTransientMongoError(err) {
  if (!err) return false;
  if (typeof err.hasErrorLabel === 'function') {
    if (
      err.hasErrorLabel('TransientTransactionError') ||
      err.hasErrorLabel('UnknownTransactionCommitResult')
    ) {
      return true;
    }
  }
  const labels = Array.isArray(err.errorLabels) ? err.errorLabels : [];
  if (
    labels.includes('TransientTransactionError') ||
    labels.includes('UnknownTransactionCommitResult')
  ) {
    return true;
  }
  return err.code === 112 || err.codeName === 'WriteConflict';
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a MongoDB replica-set transaction with bounded jittered retries on transient errors.
 * @template T
 * @param {(session: any) => Promise<T>} fn
 * @param {{ maxRetries?: number, baseDelayMs?: number, startSessionImpl?: () => Promise<any> }} [options]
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
      let result;
      await session.withTransaction(async () => {
        result = await fn(session);
      });
      return /** @type {T} */ (result);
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
