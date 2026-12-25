// Purpose: What the worker does with one job: run it idempotently, dead-letter it once its retries are spent, and poll the outbox; kept apart from BullMQ wiring so it is testable without Redis.
// @ts-check
import { observeJobDuration, observePostCommitFailure } from '../observability/metrics.js';
import { dispatchOutboxEvents, reclaimStuckDispatched } from './outboxDispatcher.js';

const RECLAIM_EVERY_TICKS = 30;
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
/** @typedef {(job: WorkflowJob, session: MongoSession, prepared?: unknown) => Promise<unknown>} WorkflowHandlerFn */
/**
 * A handler in three steps (B2): `prepare` runs once before the transaction (external calls such
 * as ML), `run` does the database work inside it, and `afterCommit` performs side effects such as
 * a real-time publish once the transaction has committed.
 * @typedef {{
 *   prepare?: (job: WorkflowJob) => Promise<unknown>,
 *   run: WorkflowHandlerFn,
 *   afterCommit?: (job: WorkflowJob, result: unknown) => Promise<void>
 * }} WorkflowHandlerSpec
 */
/** @typedef {WorkflowHandlerFn | WorkflowHandlerSpec} WorkflowHandler */
/** @typedef {ReturnType<typeof import('./retryPolicy.js').createRetryPolicy>} RetryPolicy */

/** @param {WorkflowHandler} handler @returns {WorkflowHandlerSpec} */
const toSpec = (handler) => (typeof handler === 'function' ? { run: handler } : handler);

/**
 * The job's after-commit step: the handler's own, then the caller's. A failure is logged and
 * metered, then rethrown so the job fails and its redelivery retries the step (the ledger keeps
 * it PENDING; the committed data stays).
 * @param {{
 *   job: WorkflowJob,
 *   spec: WorkflowHandlerSpec,
 *   onAfterCommitHook?: ((ctx: { job: WorkflowJob, result: unknown }) => Promise<void>) | null | undefined,
 *   logger?: LoggerLike | null | undefined
 * }} params
 */
function buildAfterCommit({ job, spec, onAfterCommitHook, logger }) {
  const { afterCommit } = spec;
  if (!afterCommit && !onAfterCommitHook) return null;
  return async (/** @type {{ result: unknown }} */ { result }) => {
    try {
      if (afterCommit) await afterCommit(job, result);
      if (onAfterCommitHook) await onAfterCommitHook({ job, result });
    } catch (err) {
      observePostCommitFailure({ jobName: job.name });
      logger?.error(
        {
          requestId: extractJobRequestId(job),
          jobId: job.id,
          jobName: job.name,
          err: err instanceof Error ? err.message : String(err),
        },
        'Side effect after commit failed; the data is committed and the step is retried on redelivery'
      );
      throw err;
    }
  };
}

/**
 * @param {{
 *   job: WorkflowJob,
 *   registry: Record<string, WorkflowHandler>,
 *   logger?: LoggerLike | null | undefined,
 *   onBeforeCommitHook?: ((ctx: { job: WorkflowJob, result: unknown, session: MongoSession }) => Promise<void>) | null | undefined,
 *   onAfterCommitHook?: ((ctx: { job: WorkflowJob, result: unknown }) => Promise<void>) | null | undefined
 * }} params
 */
export async function processWorkerJob({
  job,
  registry,
  logger,
  onBeforeCommitHook,
  onAfterCommitHook,
}) {
  const handler = registry[job.name];
  if (!handler) {
    throw new Error(`No handler registered for job type: ${job.name}`);
  }
  const spec = toSpec(handler);
  const { prepare } = spec;

  const startNs = process.hrtime.bigint();
  try {
    const res = await executeIdempotently({
      orgId: job.data?.orgId || null,
      queueName: QUEUE_NAMES.WORKFLOWS,
      jobId: job.id,
      idempotencyKey: resolveWorkerJobKey(job),
      prepare: prepare ? () => prepare(job) : null,
      onBeforeCommitHook: onBeforeCommitHook ? (ctx) => onBeforeCommitHook({ job, ...ctx }) : null,
      onAfterCommitHook: buildAfterCommit({ job, spec, onAfterCommitHook, logger }),
      handler: async (session, prepared) => {
        const result = await spec.run(job, session, prepared);
        if (job.data?.outboxEventId) {
          await queueRepository.markOutboxCompleted({ id: job.data.outboxEventId }, session);
        }
        return result;
      },
    });
    // A redelivery the ledger deduplicated (for example an event reclaimed after its work had
    // committed) still completes its outbox row, or the aggregate would stay blocked (A3).
    if (res.deduplicated && job.data?.outboxEventId) {
      await queueRepository.markOutboxCompleted({ id: job.data.outboxEventId });
    }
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
 * @param {LoggerLike | null | undefined} logger
 */
async function sendToDlq(job, err, dlqQueue, logger) {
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
    logger: logger ?? null,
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
  if (isFinalFailure(job, err, retryPolicy)) await sendToDlq(job, err, dlqQueue, logger);
}

/**
 * The worker's `failed` listener: never rejects. If dead-lettering itself fails (the database is
 * down), that is logged; the event stays DISPATCHED and is reclaimed later (A3). An unhandled
 * rejection here would end the process.
 * @param {Parameters<typeof handleWorkerFailure>[0]} params
 * @returns {Promise<void>}
 */
export async function onWorkerFailed(params) {
  try {
    await handleWorkerFailure(params);
  } catch (err) {
    params.logger?.error(
      {
        jobId: params.job?.id,
        jobName: params.job?.name,
        err: err instanceof Error ? err.message : String(err),
      },
      'Dead-lettering a failed job failed; its outbox event will be reclaimed'
    );
  }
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
  let tick = 0;
  // audit-3 L5: one round at a time; a tick that finds the last round still running is skipped.
  let running = false;
  return setInterval(() => {
    if (running) return;
    running = true;
    tick += 1;
    // About once a minute at the default 2 s poll: recover events stuck as DISPATCHED (A3).
    const reclaim =
      tick % RECLAIM_EVERY_TICKS === 0
        ? reclaimStuckDispatched({
            queue: /** @type {any} */ (workflowsQueue),
            logger,
          })
        : Promise.resolve(0);
    reclaim
      .then(() => dispatchOutboxEvents({ queue: workflowsQueue, logger }))
      .catch((/** @type {unknown} */ err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (logger) logger.error({ err: msg }, 'Outbox poll error');
      })
      .finally(() => {
        running = false;
      });
  }, pollIntervalMs);
}
