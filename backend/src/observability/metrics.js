// Purpose: Prometheus metrics registry and HTTP middleware; internal-only so metrics never leak publicly.
// @ts-check
import crypto from 'node:crypto';
import client from 'prom-client';
import mongoose from 'mongoose';

export const metricsRegistry = new client.Registry();
client.collectDefaultMetrics({ register: metricsRegistry, prefix: 'supplychainx_' });

const httpRequestsTotal = new client.Counter({
  name: 'supplychainx_http_requests_total',
  help: 'Total HTTP API requests handled',
  labelNames: ['method', 'route', 'status_code'],
  registers: [metricsRegistry],
});

const httpRequestErrorsTotal = new client.Counter({
  name: 'supplychainx_http_request_errors_total',
  help: 'Total HTTP 5xx and error responses',
  labelNames: ['method', 'route', 'status_code'],
  registers: [metricsRegistry],
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'supplychainx_http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

const bullmqQueueDepth = new client.Gauge({
  name: 'supplychainx_bullmq_queue_depth',
  help: 'Current number of BullMQ jobs by state',
  labelNames: ['queue', 'state'],
  registers: [metricsRegistry],
});

const bullmqJobDurationSeconds = new client.Histogram({
  name: 'supplychainx_bullmq_job_duration_seconds',
  help: 'BullMQ worker job execution duration in seconds',
  labelNames: ['job_name', 'outcome'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

const dlqSizeGauge = new client.Gauge({
  name: 'supplychainx_dlq_size',
  help: 'Current dead-letter queue records in MongoDB',
  labelNames: ['status'],
  registers: [metricsRegistry],
});

const outboxLagSeconds = new client.Gauge({
  name: 'supplychainx_outbox_lag_seconds',
  help: 'Age in seconds of the oldest PENDING outbox event',
  registers: [metricsRegistry],
});

const outboxPendingGauge = new client.Gauge({
  name: 'supplychainx_outbox_pending_total',
  help: 'Total PENDING outbox events waiting for dispatch',
  registers: [metricsRegistry],
});

const postCommitFailuresTotal = new client.Counter({
  name: 'supplychainx_post_commit_failures_total',
  help: 'Side effects (e.g. real-time publish) that failed after their job committed; retried on redelivery',
  labelNames: ['job_name'],
  registers: [metricsRegistry],
});

const passwordResetDeliveryFailuresTotal = new client.Counter({
  name: 'supplychainx_password_reset_delivery_failures_total',
  help: 'Password reset emails the delivery failed to send (the request still answered 202)',
  registers: [metricsRegistry],
});

const refreshGraceRetriesTotal = new client.Counter({
  name: 'supplychainx_refresh_grace_retries_total',
  help: 'Refreshes accepted as the retry of a lost reply inside the grace window (ADR-055)',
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
  // F12: a request no route matched never labels with its own path (or a mount path that may
  // carry ids), so random URLs cannot grow the label set.
  return 'unmatched';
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
 * @param {{ jobName: string, outcome?: string, durationSec: number }} params
 */
export function observeJobDuration({ jobName, outcome = 'ok', durationSec }) {
  bullmqJobDurationSeconds.observe({ job_name: jobName, outcome }, durationSec);
}

/** @param {{ jobName: string }} params */
export function observePostCommitFailure({ jobName }) {
  postCommitFailuresTotal.inc({ job_name: jobName });
}

export function observePasswordResetDeliveryFailure() {
  passwordResetDeliveryFailuresTotal.inc();
}

export const observeRefreshGraceRetry = () => refreshGraceRetriesTotal.inc();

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
  const expectedToken = config?.METRICS_TOKEN ?? '';
  const providedToken = metricsTokenFrom(req);
  if (providedToken) return Boolean(expectedToken) && tokensMatch(providedToken, expectedToken);
  // Production scrapes always need the token: a private network address proves nothing there.
  if (config?.NODE_ENV === 'production' || req.headers['x-forwarded-for']) return false;
  return isPrivateOrLoopbackIp(req.socket?.remoteAddress || req.ip);
}

/**
 * The scrape token from `X-Metrics-Token` or `Authorization: Bearer` (Prometheus `authorization`).
 * Only METRICS_TOKEN opens /metrics; the ML service's token is never accepted here.
 * @param {AuthenticatedRequest} req
 * @returns {string}
 */
function metricsTokenFrom(req) {
  const header = req.headers['x-metrics-token'];
  if (typeof header === 'string' && header) return header;
  const auth = req.headers.authorization ?? '';
  return auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
}

/**
 * Constant-time comparison, so response timing does not reveal how much of a guess was right.
 * @param {string} provided
 * @param {string} expected
 */
function tokensMatch(provided, expected) {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * @typedef {object} InfraMetricsSnapshot
 * @property {number} pendingOutbox
 * @property {Date | null} oldestPendingCreatedAt
 * @property {number} pendingDlq
 * @property {number} replayedDlq
 */

/**
 * @param {(() => Promise<InfraMetricsSnapshot>) | undefined} getInfraMetricsSnapshot
 */
async function refreshMongoGauges(getInfraMetricsSnapshot) {
  if (mongoose.connection.readyState !== 1 || typeof getInfraMetricsSnapshot !== 'function') return;
  const { pendingOutbox, oldestPendingCreatedAt, pendingDlq, replayedDlq } =
    await getInfraMetricsSnapshot();
  outboxPendingGauge.set(pendingOutbox);
  const lag = oldestPendingCreatedAt
    ? Math.max(0, (Date.now() - new Date(oldestPendingCreatedAt).getTime()) / 1000)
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
 * @param {{ getInfraMetricsSnapshot?: () => Promise<InfraMetricsSnapshot>, workflowsQueue?: WorkflowQueueLike | null }} [deps]
 */
export async function refreshInfraMetrics({ getInfraMetricsSnapshot, workflowsQueue = null } = {}) {
  await Promise.all([
    refreshMongoGauges(getInfraMetricsSnapshot),
    refreshBullmqGauges(workflowsQueue),
  ]);
}
