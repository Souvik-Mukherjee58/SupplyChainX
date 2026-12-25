// Purpose: Runs a callback in a Mongo transaction with bounded retries (H6) so multi-collection writes are atomic and a failover cannot hold a request past its budget.
// @ts-check
import mongoose from 'mongoose';
import { MONGO_SERVER_SELECTION_TIMEOUT_MS } from '../config/db.js';
import { AppError, MONGO_UNREACHABLE_ERROR_NAMES } from './errors.js';
import { observeTransactionAttempts } from '../observability/dbMetrics.js';

/** @typedef {import('../types/common.js').MongoSession} MongoSession */

/**
 * @param {unknown} err
 * @param {string} label
 */
function hasLabel(err, label) {
  if (!err || typeof err !== 'object') return false;
  const e = /** @type {{ hasErrorLabel?: (l: string) => boolean, errorLabels?: string[] }} */ (err);
  if (typeof e.hasErrorLabel === 'function' && e.hasErrorLabel(label)) return true;
  return Array.isArray(e.errorLabels) && e.errorLabels.includes(label);
}

/**
 * A failure after which the whole transaction may run again: it did not commit. An unknown
 * commit result is not one of these: the commit may have applied, so only the commit is retried.
 * @param {unknown} err
 */
function isRetryableTransaction(err) {
  return hasLabel(err, 'TransientTransactionError') || isWriteConflict(err);
}

/** @param {unknown} err */
function isUnreachable(err) {
  return MONGO_UNREACHABLE_ERROR_NAMES.has(
    /** @type {{ name?: string } | null} */ (err)?.name ?? ''
  );
}

/** @param {unknown} err */
function isWriteConflict(err) {
  const e = /** @type {{ code?: number, codeName?: string } | null} */ (err);
  return e?.code === 112 || e?.codeName === 'WriteConflict';
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The most time a transaction may spend waiting on an unreachable server, retries included (H6,
 * review R3): under a 10 s client timeout. After a failover or network error a new attempt only
 * starts while a full server-selection window (5 s) still fits, so the last one ends inside the
 * budget. Errors the server answers (write conflicts) fail in milliseconds and are not timed.
 */
export const TRANSACTION_BUDGET_MS = 9000;

/**
 * Commit; on an unknown commit result (the commit may have applied) retry only the commit while
 * the budget allows. The driver's commit is idempotent for a session's transaction.
 * @param {MongoSession} session
 * @param {() => number} remaining
 * @param {number} reserveMs
 */
async function commitWithRetry(session, remaining, reserveMs) {
  for (;;) {
    try {
      await session.commitTransaction();
      return;
    } catch (err) {
      if (!hasLabel(err, 'UnknownTransactionCommitResult') || remaining() < reserveMs) throw err;
    }
  }
}

/**
 * One attempt: start, run the callback, commit; abort on any failure before the commit applied.
 * The driver's own withTransaction is not used: it retries for up to 120 s, unbounded by any
 * option of the installed driver (timeoutMS is a no-op in mongodb 7.x).
 * @template T
 * @param {{ session: MongoSession, fn: (session: MongoSession) => Promise<T>, remaining: () => number, reserveMs: number }} params
 * @returns {Promise<T>}
 */
async function runOnce({ session, fn, remaining, reserveMs }) {
  session.startTransaction();
  try {
    const value = await fn(session);
    await commitWithRetry(session, remaining, reserveMs);
    return value;
  } catch (err) {
    if (session.inTransaction()) await session.abortTransaction().catch(() => {});
    throw err;
  }
}

/**
 * The delay before another attempt, or -1 when the error is not retryable or the retries are
 * spent, or BUDGET when a retry would not fit in the time budget (J2).
 * - The server answered (a write conflict under contention): retry after a short jittered delay.
 *   The row is held for milliseconds, so a long exponential backoff only leaves it idle.
 * - The server could not be reached (failover, network): exponential backoff, and the next
 *   attempt may block for a whole server-selection window, which must still fit (H6).
 * @param {{ err: unknown, attempt: number, maxRetries: number, baseDelayMs: number, remainingMs: number, reserveMs: number }} params
 * @returns {number}
 */
function retryDelayMs({ err, attempt, maxRetries, baseDelayMs, remainingMs, reserveMs }) {
  if (!isRetryableTransaction(err) || attempt >= maxRetries) return -1;
  const jitter = Math.floor(Math.random() * baseDelayMs);
  if (!isUnreachable(err)) {
    const delay = Math.min(CONFLICT_BACKOFF_CAP_MS, baseDelayMs * 2 ** attempt) + jitter;
    return remainingMs - delay > 0 ? delay : BUDGET;
  }
  const delay = Math.min(250, baseDelayMs * 2 ** attempt) + jitter;
  return remainingMs - delay >= reserveMs ? delay : BUDGET;
}

/** Upper bound of the jittered backoff after a write conflict. */
const CONFLICT_BACKOFF_CAP_MS = 250;

/**
 * The error a transaction ends with when it stops retrying, recorded with its attempts.
 * @param {unknown} err
 * @param {number} delay -1 (not retryable or attempts spent) or BUDGET
 * @param {number} attempts
 */
function giveUp(err, delay, attempts) {
  if (delay === BUDGET) {
    observeTransactionAttempts({ attempts, outcome: 'budget_exhausted' });
    return budgetExceeded(err);
  }
  observeTransactionAttempts({ attempts, outcome: 'failed' });
  return err;
}

/** Sentinel from retryDelayMs: the budget is spent. */
const BUDGET = -2;

/**
 * A transaction that ran out of its time budget while still retryable: a 503 the client may
 * retry (with Retry-After), never an unbounded wait (J2).
 * @param {unknown} cause
 */
function budgetExceeded(cause) {
  const err = new AppError(503, 'SERVICE_UNAVAILABLE', 'The database is busy; retry shortly', {
    reason: 'transaction_budget_exhausted',
  });
  err.cause = cause;
  return err;
}

/**
 * Runs a MongoDB replica-set transaction with bounded jittered retries on transient errors,
 * within a total time budget. The budget is the bound; the attempt cap only stops a pathological
 * loop (the driver's own withTransaction, used before H6, retried without a count limit).
 * @template T
 * @param {(session: MongoSession) => Promise<T>} fn
 * @param {{ maxRetries?: number, baseDelayMs?: number, budgetMs?: number, attemptReserveMs?: number, startSessionImpl?: () => Promise<MongoSession> }} [options]
 * @returns {Promise<T>}
 */
export async function withTransaction(
  fn,
  {
    maxRetries = 500,
    baseDelayMs = 15,
    budgetMs = TRANSACTION_BUDGET_MS,
    attemptReserveMs = MONGO_SERVER_SELECTION_TIMEOUT_MS,
    startSessionImpl = () => mongoose.startSession(),
  } = {}
) {
  const startedAt = Date.now();
  const remaining = () => budgetMs - (Date.now() - startedAt);
  for (let attempt = 0; ; attempt += 1) {
    const session = await startSessionImpl();
    try {
      const value = await runOnce({ session, fn, remaining, reserveMs: attemptReserveMs });
      observeTransactionAttempts({ attempts: attempt + 1, outcome: 'committed' });
      return value;
    } catch (err) {
      const delay = retryDelayMs({
        err,
        attempt,
        maxRetries,
        baseDelayMs,
        remainingMs: remaining(),
        reserveMs: attemptReserveMs,
      });
      if (delay < 0) throw giveUp(err, delay, attempt + 1);
      await waitMs(delay);
    } finally {
      await session.endSession();
    }
  }
}
