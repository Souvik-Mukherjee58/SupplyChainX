// Purpose: H6 (and review R3). During a MongoDB election a request answers within a bounded time instead of waiting for a new primary: reads give up server selection after 5 s, and a transaction stops at its budget, with no attempt started that could not finish within it. An unknown commit result retries the commit, never the work.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MONGO_SERVER_SELECTION_TIMEOUT_MS, connectDb } from '../../src/config/db.js';
import { TRANSACTION_BUDGET_MS, withTransaction } from '../../src/utils/transactions.js';

afterEach(() => {
  vi.restoreAllMocks();
});

/** What the driver throws while no primary can be selected, inside a transaction. */
const transient = () =>
  Object.assign(new Error('no primary'), {
    name: 'MongoServerSelectionError',
    errorLabels: ['TransientTransactionError'],
  });

/**
 * A session double for the explicit transaction API. `commitErrors` are thrown by successive
 * commits; `onStart` runs at each startTransaction.
 * @param {{ commitErrors?: unknown[], onStart?: () => void }} [opts]
 */
function fakeSession({ commitErrors = [], onStart = () => {} } = {}) {
  const calls = { start: 0, commit: 0, abort: 0, ended: 0 };
  let active = false;
  const session = {
    calls,
    startTransaction: () => {
      calls.start += 1;
      active = true;
      onStart();
    },
    commitTransaction: async () => {
      calls.commit += 1;
      const err = commitErrors.shift();
      if (err) throw err;
      active = false;
    },
    abortTransaction: async () => {
      calls.abort += 1;
      active = false;
    },
    inTransaction: () => active,
    endSession: async () => {
      calls.ended += 1;
    },
  };
  return session;
}

const labelled = (/** @type {string} */ label) =>
  Object.assign(new Error(label), {
    errorLabels: [label],
    hasErrorLabel: (/** @type {string} */ l) => l === label,
  });

describe('bounded waits during a failover (H6, R3)', () => {
  it('connects with a server-selection timeout well under a client timeout', async () => {
    const connect = vi.spyOn(mongoose, 'connect').mockResolvedValue(/** @type {any} */ (mongoose));
    await connectDb('mongodb://example.invalid:27017/x');
    expect(MONGO_SERVER_SELECTION_TIMEOUT_MS).toBeLessThanOrEqual(5000);
    expect(connect).toHaveBeenCalledWith('mongodb://example.invalid:27017/x', {
      serverSelectionTimeoutMS: MONGO_SERVER_SELECTION_TIMEOUT_MS,
    });
  });

  it('a transaction that keeps failing transiently stops at its budget', async () => {
    const session = fakeSession();
    let runs = 0;
    const started = Date.now();
    const err = await withTransaction(
      async () => {
        runs += 1;
        throw transient();
      },
      {
        budgetMs: 300,
        attemptReserveMs: 50,
        startSessionImpl: async () => /** @type {any} */ (session),
      }
    ).catch((e) => e);
    // J2: a spent budget ends as a retryable 503 that keeps the driver's error as its cause.
    expect(err).toMatchObject({
      statusCode: 503,
      details: { reason: 'transaction_budget_exhausted' },
    });
    expect(err.cause.errorLabels).toContain('TransientTransactionError');
    expect(Date.now() - started).toBeLessThan(600);
    expect(runs).toBeGreaterThan(1);
    expect(session.calls.abort).toBe(runs);
  });

  it('no attempt starts without a full server-selection window left in the budget', async () => {
    const session = fakeSession();
    let runs = 0;
    const err = await withTransaction(
      async () => {
        runs += 1;
        throw transient();
      },
      {
        budgetMs: 100,
        attemptReserveMs: 100,
        startSessionImpl: async () => /** @type {any} */ (session),
      }
    ).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(runs).toBe(1);
  });

  it('a write conflict, which the server answered, may still retry late in the budget', async () => {
    const session = fakeSession();
    let runs = 0;
    const value = await withTransaction(
      async () => {
        runs += 1;
        if (runs < 3) throw Object.assign(new Error('conflict'), { code: 112 });
        return 'ok';
      },
      {
        budgetMs: 1000,
        attemptReserveMs: 5000,
        startSessionImpl: async () => /** @type {any} */ (session),
      }
    );
    expect(value).toBe('ok');
    expect(runs).toBe(3);
  });

  it('an unknown commit result retries the commit, not the work', async () => {
    const session = fakeSession({ commitErrors: [labelled('UnknownTransactionCommitResult')] });
    let runs = 0;
    const value = await withTransaction(
      async () => {
        runs += 1;
        return 'done';
      },
      { startSessionImpl: async () => /** @type {any} */ (session) }
    );
    expect(value).toBe('done');
    expect(runs).toBe(1);
    expect(session.calls.commit).toBe(2);
  });

  it('a transient commit failure re-runs the whole transaction, and other errors abort it', async () => {
    const session = fakeSession({ commitErrors: [transient()] });
    let runs = 0;
    await withTransaction(
      async () => {
        runs += 1;
        return 'ok';
      },
      { startSessionImpl: async () => /** @type {any} */ (session) }
    );
    expect(runs).toBe(2);

    const failing = fakeSession();
    const err = await withTransaction(
      async () => {
        throw new Error('validation');
      },
      { startSessionImpl: async () => /** @type {any} */ (failing) }
    ).catch((e) => e);
    expect(err.message).toBe('validation');
    expect(failing.calls).toMatchObject({ start: 1, abort: 1, commit: 0, ended: 1 });
  });

  it('the budget is under a 10 s client timeout and leaves room for retries', () => {
    expect(TRANSACTION_BUDGET_MS).toBeLessThan(10_000);
    expect(TRANSACTION_BUDGET_MS).toBeGreaterThan(MONGO_SERVER_SELECTION_TIMEOUT_MS);
  });
});
