// Purpose: Metrics for MongoDB transactions (J2): attempts per transaction, and transactions that gave up because their time budget ran out.
// @ts-check
import client from 'prom-client';
import { metricsRegistry } from './metrics.js';

const transactionAttempts = new client.Histogram({
  name: 'supplychainx_transaction_attempts',
  help: 'Attempts a MongoDB transaction took, the first included',
  labelNames: ['outcome'],
  buckets: [1, 2, 3, 5, 10, 20, 50, 100, 200],
  registers: [metricsRegistry],
});

/** @param {{ attempts: number, outcome: 'committed' | 'failed' | 'budget_exhausted' }} params */
export function observeTransactionAttempts({ attempts, outcome }) {
  transactionAttempts.observe({ outcome }, attempts);
}
