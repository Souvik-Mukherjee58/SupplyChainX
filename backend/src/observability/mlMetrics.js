// Purpose: Metrics for calls to the ML service, registered on the shared registry: latency by model, version and outcome, and answers that were not valid JSON or broke the contract (H4).
// @ts-check
import client from 'prom-client';
import { metricsRegistry } from './metrics.js';

const mlPredictionDurationSeconds = new client.Histogram({
  name: 'supplychainx_ml_prediction_duration_seconds',
  help: 'ML prediction RPC latency in seconds',
  labelNames: ['model', 'version', 'outcome'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

const mlBadResponsesTotal = new client.Counter({
  name: 'supplychainx_ml_bad_responses_total',
  help: 'ML answers that were not valid JSON or did not match the contract (H4)',
  labelNames: ['model', 'reason'],
  registers: [metricsRegistry],
});

/**
 * @param {{ model: string, version?: string, outcome?: string, durationSec: number }} params
 */
export function observeMlPrediction({ model, version = 'unknown', outcome = 'ok', durationSec }) {
  mlPredictionDurationSeconds.observe({ model, version: String(version), outcome }, durationSec);
}

/** @param {{ model: string, reason: string }} params */
export function observeMlBadResponse({ model, reason }) {
  mlBadResponsesTotal.inc({ model, reason });
}
