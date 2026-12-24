// Purpose: Worker process entry point: consumes queues and runs outbox workflows outside the request path.
// @ts-check
import { pathToFileURL } from 'node:url';
import { Worker } from 'bullmq';
import { loadRuntimeConfig } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { createRedisClient } from './config/redis.js';
import { createQueues, QUEUE_NAMES } from './queues/queues.js';
import { defaultRetryPolicy } from './queues/retryPolicy.js';
import { dispatchOutboxEvents } from './queues/outboxDispatcher.js';
import { createWorkflowHandlers } from './queues/workerHandlers.js';
import { handleWorkerFailure, processWorkerJob, startOutboxPoller } from './queues/workerJobs.js';
import { createGracefulShutdown } from './utils/gracefulShutdown.js';

/** @typedef {import('./types/common.js').AppConfig} AppConfig */
/** @typedef {import('./types/common.js').FetchFn} FetchFn */
/** @typedef {import('./types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('./types/common.js').MongoSession} MongoSession */
/** @typedef {import('./types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('./types/common.js').WorkflowQueueLike} WorkflowQueueLike */
/** @typedef {import('./queues/workerJobs.js').WorkflowJob} WorkflowJob */
/** @typedef {import('./queues/workerJobs.js').WorkflowHandler} WorkflowHandler */

export { createWorkflowHandlers };

/**
 * Worker options; routes the queue's default backoff type to the per-error retry policy (F8).
 * @param {import('bullmq').ConnectionOptions} connection
 * @param {Record<string, unknown>} workerOptions
 * @param {import('./queues/workerJobs.js').RetryPolicy} [retryPolicy]
 * @returns {import('bullmq').WorkerOptions}
 */
function workerSettings(connection, workerOptions, retryPolicy = defaultRetryPolicy) {
  const settings = /** @type {Record<string, unknown> | undefined} */ (workerOptions['settings']);
  return {
    connection,
    concurrency: 5,
    ...workerOptions,
    settings: { backoffStrategy: retryPolicy.backoffStrategy, ...settings },
  };
}

/**
 * @param {{
 *   config: AppConfig,
 *   logger?: LoggerLike | null | undefined,
 *   handlers?: Record<string, WorkflowHandler> | null | undefined,
 *   pollIntervalMs?: number,
 *   workerOptions?: Record<string, unknown>,
 *   fetchImpl?: FetchFn,
 *   redisPublisher?: RedisClientLike | null | undefined,
 *   onBeforeCommitHook?: ((ctx: { job: WorkflowJob, result: unknown, session: MongoSession }) => Promise<void>) | null | undefined,
 *   onAfterCommitHook?: ((ctx: { job: WorkflowJob, result: unknown }) => Promise<void>) | null | undefined,
 *   retryPolicy?: import('./queues/workerJobs.js').RetryPolicy | undefined
 * }} params
 */
export function createWorkerRuntime({
  config,
  logger = null,
  handlers = null,
  pollIntervalMs = 2000,
  workerOptions = {},
  fetchImpl = globalThis.fetch,
  redisPublisher = null,
  onBeforeCommitHook = null,
  onAfterCommitHook = null,
  retryPolicy,
}) {
  const {
    connection,
    workflowsQueue,
    dlqQueue,
    close: closeQueues,
  } = createQueues(config.REDIS_URL);
  const registry = {
    ...createWorkflowHandlers({ config, logger, fetchImpl, redisPublisher }),
    ...(handlers ?? {}),
  };

  const worker = new Worker(
    QUEUE_NAMES.WORKFLOWS,
    (job) => processWorkerJob({ job, registry, logger, onBeforeCommitHook, onAfterCommitHook }),
    workerSettings(connection, workerOptions, retryPolicy)
  );

  worker.on('failed', (job, err) =>
    handleWorkerFailure({ job, err, logger, dlqQueue, retryPolicy })
  );
  const outboxTimer = startOutboxPoller({ workflowsQueue, logger, pollIntervalMs });

  return {
    worker,
    workflowsQueue,
    dlqQueue,
    async pollNow() {
      return dispatchOutboxEvents({ queue: workflowsQueue, logger });
    },
    async close() {
      if (outboxTimer) clearInterval(outboxTimer);
      await worker.close();
      await closeQueues();
    },
  };
}

/**
 * Redis is optional for the publisher (real-time notifications): without it the worker still runs.
 * @param {string} redisUrl
 * @param {LoggerLike} logger
 * @returns {Promise<RedisClientLike | null>}
 */
async function connectPublisherOrNull(redisUrl, logger) {
  try {
    return await createRedisClient(redisUrl, logger);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(
      { err: msg },
      'Worker Redis publisher connection failed; continuing without pubsub'
    );
    return null;
  }
}

/**
 * Start a worker process: connect Mongo, try Redis for pub/sub, start consuming, and drain on
 * SIGTERM. Dependencies are injectable so the real start-up path is tested.
 * @param {{
 *   config?: AppConfig,
 *   logger?: LoggerLike,
 *   connect?: (uri: string) => Promise<unknown>,
 *   disconnect?: () => Promise<void>,
 *   onExit?: (code: number) => void,
 *   registerSignals?: boolean
 * }} [params]
 */
export async function startWorker({
  config = loadRuntimeConfig(),
  logger = createLogger(config.LOG_LEVEL),
  connect = connectDb,
  disconnect = disconnectDb,
  onExit = (code) => process.exit(code),
  registerSignals = true,
} = {}) {
  await connect(config.MONGO_URI);
  const redisPublisher = await connectPublisherOrNull(config.REDIS_URL, logger);

  const runtime = createWorkerRuntime({ config, logger, redisPublisher });
  logger.info({ env: config.NODE_ENV }, 'SupplyChainX BullMQ worker listening');

  const shutdown = createGracefulShutdown({
    logger,
    workerRuntime: runtime,
    redisClients: [redisPublisher],
    disconnectDbFn: disconnect,
    onExit,
  });

  if (registerSignals) {
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  }
  return { runtime, shutdown, redisPublisher };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startWorker().catch((err) => {
    createLogger('error').fatal({ err }, 'Failed to start worker');
    process.exit(1);
  });
}
