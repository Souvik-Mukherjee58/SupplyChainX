// Purpose: Maps queue job names to workflow handlers and derives each job's idempotency key.
// @ts-check
import { publishOrgNotification } from '../realtime/socket.js';
import { prepareAnomalyCheck, processAnomalyCheck } from '../workflows/anomalyWorkflow.js';
import {
  extractOutcomeNotification,
  toAnomalyCheckEventPayload,
  toLowStockEventPayload,
} from '../workflows/eventPayloads.js';
import { prepareLowStockReorder, processLowStockReorder } from '../workflows/reorderWorkflow.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../types/events.js').WorkflowJobData} WorkflowJobData */
/** @typedef {import('bullmq').Job<WorkflowJobData>} WorkflowJob */
/** @typedef {import('./workerJobs.js').WorkflowHandler} WorkflowHandler */

/**
 * @param {RedisClientLike | null} redisPublisher
 * @param {object} outcome
 */
async function publishNotificationIfNew(redisPublisher, outcome) {
  if ('deduplicated' in outcome && outcome.deduplicated) return;
  const target = extractOutcomeNotification(outcome);
  if (target && redisPublisher) {
    await publishOrgNotification(
      redisPublisher,
      target.orgId,
      'notification:created',
      target.notification
    );
  }
}

/** @param {WorkflowJob} job */
export function extractJobRequestId(job) {
  const payload = job.data?.payload;
  const nestedRequestId =
    typeof payload === 'object' && payload !== null && 'requestId' in payload
      ? payload.requestId
      : null;
  return (
    job.data?.requestId || (typeof nestedRequestId === 'string' ? nestedRequestId : null) || null
  );
}

/** @param {WorkflowJob} job */
function extractJobEventKey(job) {
  return job.data?.eventKey || job.data?.idempotencyKey || String(job.id ?? '');
}

/** @param {WorkflowJob} job */
export function resolveWorkerJobKey(job) {
  return job.data?.eventKey || job.data?.idempotencyKey || `${job.name}:${String(job.id ?? '')}`;
}

/**
 * @typedef {{
 *   config: AppConfig,
 *   logger: LoggerLike | null,
 *   fetchImpl: FetchFn,
 *   publishAfterCommit: (job: WorkflowJob, result: unknown) => Promise<void>
 * }} HandlerDeps
 */

/** @param {HandlerDeps} deps @returns {import('./workerJobs.js').WorkflowHandlerSpec} */
function lowStockHandler({ config, logger, fetchImpl, publishAfterCommit }) {
  return {
    prepare: async (job) =>
      prepareLowStockReorder({
        payload: toLowStockEventPayload(job.data?.payload || job.data),
        config,
        fetchImpl,
        requestId: extractJobRequestId(job),
      }),
    run: async (job, session, prepared) => {
      const requestId = extractJobRequestId(job);
      logger?.info({ requestId, jobId: job.id, jobName: job.name }, 'Executing low-stock workflow');
      return processLowStockReorder({
        payload: toLowStockEventPayload(job.data?.payload || job.data),
        eventKey: extractJobEventKey(job),
        prepared: /** @type {import('../workflows/reorderWorkflow.js').PreparedReorder | null} */ (
          prepared
        ),
        config,
        session,
      });
    },
    afterCommit: publishAfterCommit,
  };
}

/** @param {HandlerDeps} deps @returns {import('./workerJobs.js').WorkflowHandlerSpec} */
function anomalyHandler({ config, logger, fetchImpl, publishAfterCommit }) {
  return {
    prepare: async (job) =>
      prepareAnomalyCheck({
        payload: toAnomalyCheckEventPayload(job.data?.payload || job.data),
        config,
        fetchImpl,
        requestId: extractJobRequestId(job),
      }),
    run: async (job, session, prepared) => {
      const requestId = extractJobRequestId(job);
      logger?.info({ requestId, jobId: job.id, jobName: job.name }, 'Executing anomaly workflow');
      return processAnomalyCheck({
        payload: toAnomalyCheckEventPayload(job.data?.payload || job.data),
        prepared:
          /** @type {import('../workflows/anomalyWorkflow.js').PreparedAnomalyCheck | null} */ (
            prepared
          ),
        session,
      });
    },
    afterCommit: publishAfterCommit,
  };
}

/**
 * Each workflow runs in three steps (B2): ML calls before the transaction (`prepare`), database
 * work inside it (`run`), and the real-time publish only after it commits (`afterCommit`).
 * @param {{
 *   config: AppConfig,
 *   logger?: LoggerLike | null | undefined,
 *   fetchImpl?: FetchFn,
 *   redisPublisher?: RedisClientLike | null | undefined
 * }} params
 * @returns {Record<string, WorkflowHandler>}
 */
export function createWorkflowHandlers({
  config,
  logger = null,
  fetchImpl = globalThis.fetch,
  redisPublisher = null,
}) {
  /** @type {HandlerDeps} */
  const deps = {
    config,
    logger,
    fetchImpl,
    publishAfterCommit: async (_job, result) =>
      publishNotificationIfNew(redisPublisher, /** @type {object} */ (result)),
  };
  return {
    'inventory.low_stock': lowStockHandler(deps),
    'inventory.anomaly_check': anomalyHandler(deps),
    // F31: never in production. (Worker tests pass a config with only REDIS_URL.)
    ...(config.NODE_ENV === 'production' ? {} : TEST_HANDLERS),
  };
}

/** @type {Record<string, (job: WorkflowJob) => Promise<unknown>>} */
const TEST_HANDLERS = {
  'test.echo': async (job) => ({ echoed: job.data?.payload ?? null }),
  'test.fail_always': async () => {
    throw new Error('Intentional terminal worker test failure');
  },
};
