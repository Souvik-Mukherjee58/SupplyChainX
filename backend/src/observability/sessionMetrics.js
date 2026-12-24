// Purpose: Metrics for the per-request session check (G3), registered on the shared registry.
// @ts-check
import client from 'prom-client';
import { metricsRegistry } from './metrics.js';

const tokenCheckUnavailableTotal = new client.Counter({
  name: 'supplychainx_token_check_unavailable_total',
  help: 'Requests whose token version could not be checked: reads allowed, writes refused (G3)',
  labelNames: ['outcome'],
  registers: [metricsRegistry],
});

/** @param {{ outcome: 'allowed_read' | 'refused_write' }} params */
export function observeTokenCheckUnavailable({ outcome }) {
  tokenCheckUnavailableTotal.inc({ outcome });
}
