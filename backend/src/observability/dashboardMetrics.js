// Purpose: Metrics for dashboard summaries (overnight-6 P1): how each one served was obtained, so the cache hit rate under load can be read from /metrics.
// @ts-check
import client from 'prom-client';
import { metricsRegistry } from './metrics.js';

const dashboardSummaryTotal = new client.Counter({
  name: 'supplychainx_dashboard_summary_total',
  help: 'Dashboard summaries served, by source: fresh (cached, no write since), stale (last known, within the staleness bound), computed (aggregated for this request)',
  labelNames: ['source'],
  registers: [metricsRegistry],
});

/** @param {'fresh' | 'stale' | 'computed'} source */
export function observeDashboardSummary(source) {
  dashboardSummaryTotal.inc({ source });
}
