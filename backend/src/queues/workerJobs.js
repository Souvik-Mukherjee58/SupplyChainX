// Purpose: What the worker does with one job: run it idempotently, dead-letter it once its retries are spent, and poll the outbox; kept apart from BullMQ wiring so it is testable without Redis.
// @ts-check
import { observeJobDuration } from '../observability/metrics.js';
import { dispatchOutboxEvents } from './outboxDispatcher.js';
import { executeIdempotently, recordDeadLetter } from './processor.js';
import { QUEUE_NAMES } from './queues.js';
import { defaultRetryPolicy, isFinalFailure } from './retryPolicy.js';
import { queueRepository } from './repository.js';
import { extractJobRequestId, resolveWorkerJobKey } from './workerHandlers.js';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {import('../types/common.js').WorkflowQueueLike} WorkflowQueueLike */
/** @typedef {import('../types/events.js').WorkflowJobData} WorkflowJobData */
/** @typedef {import('bullmq').Job<WorkflowJobData>} WorkflowJob */
/** @typedef {(job: WorkflowJob, session: MongoSession) => Promise<unknown>} WorkflowHandlerFn */
/** @typedef {ReturnType<typeof import('./retryPolicy.js').createRetryPolicy>} RetryPolicy */

/**
 * @param {{
 *   job: WorkflowJob,
 *   registry: Record<string, WorkflowHandlerFn>,
 *   onBeforeCommitHook?: ((ctx: { job: WorkflowJob, result: unknown, session: MongoSession }) => Promise<void>) | null | undefined,
 *   onAfterCommitHook?: ((ctx: { job: WorkflowJob, result: unknown }) => Promise<void>) | null | undefined
 * }} params
 */
export async function processWorkerJob({ job, registry, onBeforeCommitHook, onAfterCommitHook }) {
  const handler = registry[job.name];
  if (!handler) {
    throw new Error(`No handler registered for job type: ${job.name}`);
  }

  const startNs = process.hrtime.bigint();
  try {
    const res = await executeIdempotently({
      orgId: job.data?.orgId || null,
      queueName: QUEUE_NAMES.WORKFLOWS,
      jobId: job.id,
      idempotencyKey: resolveWorkerJobKey(job),
      onBeforeCommitHook: onBeforeCommitHook ? (ctx) => onBeforeCommitHook({ job, ...ctx }) : null,
      onAfterCommitHook: onAfterCommitHook ? (ctx) => onAfterCommitHook({ job, ...ctx }) : null,
      handler: async (session) => {
        const result = await handler(job, session);
        if (job.data?.outboxEventId) {
          await queueRepository.markOutboxCompleted({ id: job.data.outboxEventId }, session);
        }
        return result;
      },
    });
    observeJobDuration({
      jobName: job.name,
      outcome: 'ok',
      durationSec: Number(process.hrtime.bigint() - startNs) / 1e9,
    });
    return res;
  } catch (err) {
    observeJobDuration({
      jobName: job.name,
      outcome: 'error',
      durationSec: Number(process.hrtime.bigint() - startNs) / 1e9,
    });
    throw err;
  }
}

/**
 * @param {WorkflowJob} job
 * @param {Error} err
 * @param {WorkflowQueueLike} dlqQueue
 */
async function sendToDlq(job, err, dlqQueue) {
  const data = job.data || {};
  await recordDeadLetter({
    orgId: data.orgId || null,
    queueName: QUEUE_NAMES.WORKFLOWS,
    jobName: job.name,
    jobId: job.id,
    idempotencyKey: resolveWorkerJobKey(job),
    payload: data,
    attemptsMade: job.attemptsMade,
    errorMessage: err.message,
    dlqQueue,
    outboxEventId: data.outboxEventId || null,
  });
}

/**
 * @param {{
 *   job: WorkflowJob | undefined,
 *   err: Error,
 *   logger?: LoggerLike | null | undefined,
 *   dlqQueue: WorkflowQueueLike,
 *   retryPolicy?: RetryPolicy | undefined
 * }} params
 */
export async function handleWorkerFailure({
  job,
  err,
  logger,
  dlqQueue,
  retryPolicy = defaultRetryPolicy,
}) {
  if (!job) return;
  const maxAttempts = job.opts?.attempts ?? 1;
  logger?.warn(
    {
      requestId: extractJobRequestId(job),
      jobId: job.id,
      name: job.name,
      attemptsMade: job.attemptsMade,
      maxAttempts,
      err: err.message,
    },
    'Worker job failed'
  );
  if (isFinalFailure(job, err, retryPolicy)) await sendToDlq(job, err, dlqQueue);
}

/**
 * @param {{
 *   workflowsQueue: WorkflowQueueLike,
 *   logger?: LoggerLike | null | undefined,
 *   pollIntervalMs: number
 * }} params
 */
export function startOutboxPoller({ workflowsQueue, logger, pollIntervalMs }) {
  if (pollIntervalMs <= 0) return null;
  return setInterval(() => {
    dispatchOutboxEvents({ queue: workflowsQueue, logger }).catch((/** @type {unknown} */ err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (logger) logger.error({ err: msg }, 'Outbox poll error');
    });
  }, pollIntervalMs);
}
