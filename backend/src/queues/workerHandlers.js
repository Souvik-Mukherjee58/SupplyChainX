// Purpose: Maps queue job names to workflow handlers and derives each job's idempotency key.
// @ts-check
import { publishOrgNotification } from '../realtime/socket.js';
import { processAnomalyCheck } from '../workflows/anomalyWorkflow.js';
import {
  extractOutcomeNotification,
  toAnomalyCheckEventPayload,
  toLowStockEventPayload,
} from '../workflows/eventPayloads.js';
import { processLowStockReorder } from '../workflows/reorderWorkflow.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */
/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../types/events.js').WorkflowJobData} WorkflowJobData */
/** @typedef {import('bullmq').Job<WorkflowJobData>} WorkflowJob */
/** @typedef {(job: WorkflowJob, session: MongoSession) => Promise<unknown>} WorkflowHandlerFn */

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
export function extractJobEventKey(job) {
  return job.data?.eventKey || job.data?.idempotencyKey || String(job.id ?? '');
}

/** @param {WorkflowJob} job */
export function resolveWorkerJobKey(job) {
  return job.data?.eventKey || job.data?.idempotencyKey || `${job.name}:${String(job.id ?? '')}`;
}

/**
 * @param {{
 *   config: AppConfig,
 *   logger?: LoggerLike | null | undefined,
 *   fetchImpl?: FetchFn,
 *   redisPublisher?: RedisClientLike | null | undefined
 * }} params
 * @returns {Record<string, WorkflowHandlerFn>}
 */
export function createWorkflowHandlers({
  config,
  logger = null,
  fetchImpl = globalThis.fetch,
  redisPublisher = null,
}) {
  return {
    'inventory.low_stock': async (job, session) => {
      const requestId = extractJobRequestId(job);
      logger?.info({ requestId, jobId: job.id, jobName: job.name }, 'Executing low-stock workflow');
      const outcome = await processLowStockReorder({
        payload: toLowStockEventPayload(job.data?.payload || job.data),
        eventKey: extractJobEventKey(job),
        config,
        fetchImpl,
        requestId,
        session,
      });
      await publishNotificationIfNew(redisPublisher, outcome);
      return outcome;
    },
    'inventory.anomaly_check': async (job, session) => {
      const requestId = extractJobRequestId(job);
      logger?.info({ requestId, jobId: job.id, jobName: job.name }, 'Executing anomaly workflow');
      const outcome = await processAnomalyCheck({
        payload: toAnomalyCheckEventPayload(job.data?.payload || job.data),
        config,
        fetchImpl,
        requestId,
        session,
      });
      await publishNotificationIfNew(redisPublisher, outcome);
      return outcome;
    },
    'test.echo': async (job) => {
      return { echoed: job.data?.payload ?? null };
    },
    'test.fail_always': async () => {
      throw new Error('Intentional terminal worker test failure');
    },
  };
}
