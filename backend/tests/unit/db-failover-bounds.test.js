// Purpose: H6. During a MongoDB election a request answers within a bounded time instead of waiting for a new primary: reads give up server selection after 5 s, a transaction (driver retries included) stops at its budget, and the driver's operation timeout is a retryable 503.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MONGO_SERVER_SELECTION_TIMEOUT_MS, connectDb } from '../../src/config/db.js';
import { createErrorHandler } from '../../src/middleware/errorHandler.js';
import { TRANSACTION_BUDGET_MS, withTransaction } from '../../src/utils/transactions.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const transient = () =>
  Object.assign(new Error('not primary'), { errorLabels: ['TransientTransactionError'] });

describe('bounded waits during a failover (H6)', () => {
  it('connects with a server-selection timeout well under a client timeout', async () => {
    const connect = vi.spyOn(mongoose, 'connect').mockResolvedValue(/** @type {any} */ (mongoose));
    await connectDb('mongodb://example.invalid:27017/x');
    expect(MONGO_SERVER_SELECTION_TIMEOUT_MS).toBeLessThanOrEqual(5000);
    expect(connect).toHaveBeenCalledWith('mongodb://example.invalid:27017/x', {
      serverSelectionTimeoutMS: MONGO_SERVER_SELECTION_TIMEOUT_MS,
    });
  });

  it('a transaction that keeps failing transiently stops at its budget', async () => {
    let attempts = 0;
    const session = {
      withTransaction: async () => {
        attempts += 1;
        throw transient();
      },
      endSession: async () => {},
    };
    const started = Date.now();
    const err = await withTransaction(async () => 'never', {
      budgetMs: 300,
      startSessionImpl: async () => /** @type {any} */ (session),
    }).catch((e) => e);
    const elapsed = Date.now() - started;
    expect(err.errorLabels).toContain('TransientTransactionError');
    expect(elapsed).toBeLessThan(900);
    expect(attempts).toBeGreaterThan(1);
  });

  it('each session carries the remaining budget as its operation timeout', async () => {
    const sessions = [];
    const start = vi.spyOn(mongoose, 'startSession').mockImplementation(
      /** @type {any} */ (
        async (/** @type {any} */ opts) => {
          sessions.push(opts);
          return {
            withTransaction: async (/** @type {() => Promise<void>} */ fn) => fn(),
            endSession: async () => {},
          };
        }
      )
    );
    await expect(withTransaction(async () => 'ok')).resolves.toBe('ok');
    expect(start).toHaveBeenCalledTimes(1);
    expect(sessions[0].defaultTimeoutMS).toBeGreaterThan(0);
    expect(sessions[0].defaultTimeoutMS).toBeLessThanOrEqual(TRANSACTION_BUDGET_MS);
    expect(TRANSACTION_BUDGET_MS).toBeLessThan(10_000);
  });

  it("the driver's operation timeout is a retryable 503", () => {
    const out = {
      status: 0,
      body: /** @type {any} */ (null),
      headers: /** @type {Record<string, string>} */ ({}),
    };
    const res = {
      statusCode: 200,
      locals: {},
      getHeader: (/** @type {string} */ k) => out.headers[k.toLowerCase()],
      status(/** @type {number} */ code) {
        out.status = code;
        return this;
      },
      setHeader(/** @type {string} */ k, /** @type {string} */ v) {
        out.headers[k.toLowerCase()] = v;
      },
      json(/** @type {any} */ body) {
        out.body = body;
        return this;
      },
    };
    const err = Object.assign(new Error('Timed out during operation'), {
      name: 'MongoOperationTimeoutError',
    });
    createErrorHandler(null)(err, /** @type {any} */ ({}), /** @type {any} */ (res), () => {});
    expect(out.status).toBe(503);
    expect(out.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(out.headers['retry-after']).toBe('1');
  });
});
