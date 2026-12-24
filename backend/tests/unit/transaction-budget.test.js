// Purpose: J2. Every retry in withTransaction is bounded by the time budget, write conflicts included: a transaction that keeps conflicting ends with a retryable 503 (reason transaction_budget_exhausted) near its budget, not after hundreds of attempts.
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../src/utils/transactions.js';

function conflictingSession() {
  let active = false;
  return {
    startTransaction: () => {
      active = true;
    },
    commitTransaction: async () => {
      active = false;
    },
    abortTransaction: async () => {
      active = false;
    },
    inTransaction: () => active,
    endSession: async () => {},
  };
}

describe('transaction time budget (J2)', () => {
  it('a transaction that keeps hitting write conflicts gives up at its budget with a 503', async () => {
    let runs = 0;
    const started = Date.now();
    const err = await withTransaction(
      async () => {
        runs += 1;
        throw Object.assign(new Error('WriteConflict'), { code: 112, codeName: 'WriteConflict' });
      },
      { budgetMs: 400, startSessionImpl: async () => /** @type {any} */ (conflictingSession()) }
    ).catch((e) => e);
    const elapsed = Date.now() - started;
    expect(err).toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      details: { reason: 'transaction_budget_exhausted' },
    });
    expect(err.cause).toMatchObject({ code: 112 });
    expect(elapsed).toBeLessThan(700);
    expect(runs).toBeGreaterThan(1);
    expect(runs).toBeLessThan(500);
  });
});
