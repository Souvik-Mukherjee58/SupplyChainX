// Purpose: Metrics for MongoDB transactions (J2): attempts per transaction, transactions that gave up because their time budget ran out, and the wait in a balance row's queue (overnight-6 P2).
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

const rowQueueWait = new client.Histogram({
  name: 'supplychainx_row_queue_wait_seconds',
  help: 'Time a stock movement waited in its balance row queue before its transaction (J2; overnight-6 P2)',
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [metricsRegistry],
});

/** @param {number} waitedMs */
export function observeRowQueueWait(waitedMs) {
  rowQueueWait.observe(waitedMs / 1000);
}
