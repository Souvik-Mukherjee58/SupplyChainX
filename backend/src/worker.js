import { pathToFileURL } from 'node:url';
import { Worker } from 'bullmq';
import { loadConfig, loadEnvFileIfPresent } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { createRedisClient } from './config/redis.js';
import { observeJobDuration } from './observability/metrics.js';
import { createQueues, QUEUE_NAMES } from './queues/queues.js';
import { OutboxEvent } from './queues/models.js';
import { dispatchOutboxEvents, executeIdempotently, recordDeadLetter } from './queues/processor.js';
import { publishOrgNotification } from './realtime/socket.js';
import { createGracefulShutdown } from './utils/gracefulShutdown.js';
import { processAnomalyCheck } from './workflows/anomalyWorkflow.js';
import { processLowStockReorder } from './workflows/reorderWorkflow.js';

async function publishNotificationIfNew(redisPublisher, outcome) {
  if (!outcome.deduplicated && outcome.notification && redisPublisher) {
    await publishOrgNotification(
      redisPublisher,
      outcome.notification.orgId,
      'notification:created',
      outcome.notification
    );
  }
}

function extractRequestId(job) {
  return job.data?.requestId || job.data?.payload?.requestId || null;
}

function extractEventKey(job) {
  return job.data?.eventKey || job.data?.idempotencyKey || job.id;
}

export function createWorkflowHandlers({
  config,
  logger = null,
  fetchImpl = globalThis.fetch,
  redisPublisher = null,
} = {}) {
  return {
    'inventory.low_stock': async (job, session) => {
      const requestId = extractRequestId(job);
      logger?.info({ requestId, jobId: job.id, jobName: job.name }, 'Executing low-stock workflow');
      const outcome = await processLowStockReorder({
        payload: job.data?.payload || job.data,
        eventKey: extractEventKey(job),
        config,
        fetchImpl,
        requestId,
        session,
      });
      await publishNotificationIfNew(redisPublisher, outcome);
      return outcome;
    },
    'inventory.anomaly_check': async (job, session) => {
      const requestId = job.data?.requestId ?? job.data?.payload?.requestId ?? null;
      logger?.info({ requestId, jobId: job.id, jobName: job.name }, 'Executing anomaly workflow');
      const outcome = await processAnomalyCheck({
        payload: job.data?.payload || job.data,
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

function resolveJobKey(job) {
  return job.data?.eventKey || job.data?.idempotencyKey || `${job.name}:${job.id}`;
}

async function processWorkerJob({ job, registry, onBeforeCommitHook, onAfterCommitHook }) {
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
      idempotencyKey: resolveJobKey(job),
      onBeforeCommitHook: onBeforeCommitHook ? (ctx) => onBeforeCommitHook({ job, ...ctx }) : null,
      onAfterCommitHook: onAfterCommitHook ? (ctx) => onAfterCommitHook({ job, ...ctx }) : null,
      handler: async (session) => {
        const result = await handler(job, session);
        if (job.data?.outboxEventId) {
          await OutboxEvent.updateOne(
            { _id: job.data.outboxEventId },
            { $set: { status: 'COMPLETED', completedAt: new Date() } },
            { session }
          );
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

async function sendToDlqIfExhausted(job, err, maxAttempts, dlqQueue) {
  if (job.attemptsMade < maxAttempts) return;
  const data = job.data || {};
  await recordDeadLetter({
    orgId: data.orgId || null,
    queueName: QUEUE_NAMES.WORKFLOWS,
    jobName: job.name,
    jobId: job.id,
    idempotencyKey: resolveJobKey(job),
    payload: data,
    attemptsMade: job.attemptsMade,
    errorMessage: err.message,
    dlqQueue,
    outboxEventId: data.outboxEventId || null,
  });
}

async function handleWorkerFailure({ job, err, logger, dlqQueue }) {
  if (!job) return;
  const maxAttempts = job.opts?.attempts ?? 1;
  logger?.warn(
    {
      requestId: extractRequestId(job),
      jobId: job.id,
      name: job.name,
      attemptsMade: job.attemptsMade,
      maxAttempts,
      err: err.message,
    },
    'Worker job failed'
  );
  await sendToDlqIfExhausted(job, err, maxAttempts, dlqQueue);
}

function startOutboxPoller({ workflowsQueue, logger, pollIntervalMs }) {
  if (pollIntervalMs <= 0) return null;
  return setInterval(() => {
    dispatchOutboxEvents({ queue: workflowsQueue, logger }).catch((err) => {
      if (logger) logger.error({ err: err.message }, 'Outbox poll error');
    });
  }, pollIntervalMs);
}

export function createWorkerRuntime({
  config,
  logger,
  handlers = null,
  pollIntervalMs = 2000,
  workerOptions = {},
  fetchImpl = globalThis.fetch,
  redisPublisher = null,
  onBeforeCommitHook = null,
  onAfterCommitHook = null,
} = {}) {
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
    (job) => processWorkerJob({ job, registry, onBeforeCommitHook, onAfterCommitHook }),
    { connection, concurrency: 5, ...workerOptions }
  );

  worker.on('failed', (job, err) => handleWorkerFailure({ job, err, logger, dlqQueue }));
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

export async function startWorker() {
  loadEnvFileIfPresent();
  const config = loadConfig(process.env);
  const logger = createLogger(config.LOG_LEVEL);

  await connectDb(config.MONGO_URI);
  let redisPublisher = null;
  try {
    redisPublisher = await createRedisClient(config.REDIS_URL, logger);
  } catch (err) {
    logger.warn(
      { err: err.message },
      'Worker Redis publisher connection failed; continuing without pubsub'
    );
  }

  const runtime = createWorkerRuntime({ config, logger, redisPublisher });
  logger.info({ env: config.NODE_ENV }, 'SupplyChainX BullMQ worker listening');

  const shutdown = createGracefulShutdown({
    logger,
    workerRuntime: runtime,
    redisClients: [redisPublisher],
    disconnectDbFn: disconnectDb,
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  return runtime;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startWorker().catch((err) => {
    console.error('Failed to start worker:', err);
    process.exit(1);
  });
}
