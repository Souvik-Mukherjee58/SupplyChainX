// @ts-check
import client from 'prom-client';
import mongoose from 'mongoose';

export const metricsRegistry = new client.Registry();
client.collectDefaultMetrics({ register: metricsRegistry, prefix: 'supplychainx_' });

export const httpRequestsTotal = new client.Counter({
  name: 'supplychainx_http_requests_total',
  help: 'Total HTTP API requests handled',
  labelNames: ['method', 'route', 'status_code'],
  registers: [metricsRegistry],
});

export const httpRequestErrorsTotal = new client.Counter({
  name: 'supplychainx_http_request_errors_total',
  help: 'Total HTTP 5xx and error responses',
  labelNames: ['method', 'route', 'status_code'],
  registers: [metricsRegistry],
});

export const httpRequestDurationSeconds = new client.Histogram({
  name: 'supplychainx_http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

export const bullmqQueueDepth = new client.Gauge({
  name: 'supplychainx_bullmq_queue_depth',
  help: 'Current number of BullMQ jobs by state',
  labelNames: ['queue', 'state'],
  registers: [metricsRegistry],
});

export const bullmqJobDurationSeconds = new client.Histogram({
  name: 'supplychainx_bullmq_job_duration_seconds',
  help: 'BullMQ worker job execution duration in seconds',
  labelNames: ['job_name', 'outcome'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

export const dlqSizeGauge = new client.Gauge({
  name: 'supplychainx_dlq_size',
  help: 'Current dead-letter queue records in MongoDB',
  labelNames: ['status'],
  registers: [metricsRegistry],
});

export const outboxLagSeconds = new client.Gauge({
  name: 'supplychainx_outbox_lag_seconds',
  help: 'Age in seconds of the oldest PENDING outbox event',
  registers: [metricsRegistry],
});

export const outboxPendingGauge = new client.Gauge({
  name: 'supplychainx_outbox_pending_total',
  help: 'Total PENDING outbox events waiting for dispatch',
  registers: [metricsRegistry],
});

export const mlPredictionDurationSeconds = new client.Histogram({
  name: 'supplychainx_ml_prediction_duration_seconds',
  help: 'ML prediction RPC latency in seconds',
  labelNames: ['model', 'version', 'outcome'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */
/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */

/**
 * @param {AuthenticatedRequest} req
 * @returns {string}
 */
function resolveRouteLabel(req) {
  if (req.route?.path) return `${req.baseUrl || ''}${String(req.route.path)}`;
  return req.baseUrl || req.path || 'unmatched';
}

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 * @param {ExpressNextFunction} next
 */
export function httpMetricsMiddleware(req, res, next) {
  if (req.path === '/metrics') return next();
  const startNs = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    const labels = {
      method: req.method,
      route: resolveRouteLabel(req),
      status_code: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, durationSec);
    if (res.statusCode >= 500) {
      httpRequestErrorsTotal.inc(labels);
    }
  });
  return next();
}

/**
 * @param {{ model: string, version?: string, outcome?: string, durationSec: number }} params
 */
export function observeMlPrediction({ model, version = 'unknown', outcome = 'ok', durationSec }) {
  mlPredictionDurationSeconds.observe({ model, version: String(version), outcome }, durationSec);
}

/**
 * @param {{ jobName: string, outcome?: string, durationSec: number }} params
 */
export function observeJobDuration({ jobName, outcome = 'ok', durationSec }) {
  bullmqJobDurationSeconds.observe({ job_name: jobName, outcome }, durationSec);
}

/**
 * @param {string | undefined} rawIp
 * @returns {boolean}
 */
function isPrivateOrLoopbackIp(rawIp) {
  const ip = String(rawIp || '').replace(/^::ffff:/, '');
  if (!ip) return false;
  return (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip)
  );
}

/**
 * @param {AuthenticatedRequest} req
 * @param {AppConfig | undefined} config
 * @returns {boolean}
 */
export function isInternalMetricsRequest(req, config) {
  const expectedToken = config?.METRICS_TOKEN || config?.ML_INTERNAL_TOKEN;
  const providedToken = req.headers['x-metrics-token'] || req.headers['x-internal-token'];
  if (providedToken) return Boolean(expectedToken && providedToken === expectedToken);
  if (req.headers['x-forwarded-for']) return false;
  return isPrivateOrLoopbackIp(req.socket?.remoteAddress || req.ip);
}

/**
 * @typedef {object} MetricsOutboxCountable
 * @property {(filter: { status: 'PENDING' }) => PromiseLike<number>} countDocuments
 * @property {(filter: { status: 'PENDING' }) => { sort: (s: { createdAt: 1 }) => { select: (p: string) => { lean: () => PromiseLike<{ createdAt?: Date | null } | null> } } }} findOne
 */

/**
 * @typedef {object} MetricsDlqCountable
 * @property {(filter: { status: 'PENDING' | 'REPLAYED' }) => PromiseLike<number>} countDocuments
 */

/**
 * @param {MetricsOutboxCountable | undefined} OutboxEvent
 * @param {MetricsDlqCountable | undefined} DeadLetterRecord
 */
async function refreshMongoGauges(OutboxEvent, DeadLetterRecord) {
  if (mongoose.connection.readyState !== 1 || !OutboxEvent || !DeadLetterRecord) return;
  const [pendingCount, oldestPending, pendingDlq, replayedDlq] = await Promise.all([
    OutboxEvent.countDocuments({ status: 'PENDING' }),
    OutboxEvent.findOne({ status: 'PENDING' }).sort({ createdAt: 1 }).select('createdAt').lean(),
    DeadLetterRecord.countDocuments({ status: 'PENDING' }),
    DeadLetterRecord.countDocuments({ status: 'REPLAYED' }),
  ]);
  outboxPendingGauge.set(pendingCount);
  const lag = oldestPending?.createdAt
    ? Math.max(0, (Date.now() - new Date(oldestPending.createdAt).getTime()) / 1000)
    : 0;
  outboxLagSeconds.set(lag);
  dlqSizeGauge.set({ status: 'PENDING' }, pendingDlq);
  dlqSizeGauge.set({ status: 'REPLAYED' }, replayedDlq);
}

/**
 * @param {WorkflowQueueLike | null | undefined} workflowsQueue
 */
async function refreshBullmqGauges(workflowsQueue) {
  if (!workflowsQueue || typeof workflowsQueue.getJobCounts !== 'function') return;
  const counts = await workflowsQueue
    .getJobCounts('waiting', 'active', 'delayed')
    .catch(() => null);
  if (!counts) return;
  const qName = workflowsQueue.name || 'workflows';
  bullmqQueueDepth.set({ queue: qName, state: 'waiting' }, counts.waiting ?? 0);
  bullmqQueueDepth.set({ queue: qName, state: 'active' }, counts.active ?? 0);
  bullmqQueueDepth.set({ queue: qName, state: 'delayed' }, counts.delayed ?? 0);
}

/**
 * Refresh outbox, DLQ, and BullMQ depth gauges prior to metrics exposition.
 * @param {{ OutboxEvent?: MetricsOutboxCountable, DeadLetterRecord?: MetricsDlqCountable, workflowsQueue?: WorkflowQueueLike | null }} [deps]
 */
export async function refreshInfraMetrics({
  OutboxEvent,
  DeadLetterRecord,
  workflowsQueue = null,
} = {}) {
  await Promise.all([
    refreshMongoGauges(OutboxEvent, DeadLetterRecord),
    refreshBullmqGauges(workflowsQueue),
  ]);
}
