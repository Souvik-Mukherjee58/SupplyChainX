// Purpose: API process entry point: load config, connect dependencies, start HTTP (and, with WORKER_IN_PROCESS, the queue worker), and shut down gracefully.
// @ts-check
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { assertProductionSecrets, loadRuntimeConfig } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { createReadinessCheck } from './config/readiness.js';
import { createReconnectingRedisClient, createRedisClient } from './config/redis.js';
import { createQueues } from './queues/queues.js';
import { attachSocketServer, subscribeRedisNotifications } from './realtime/socket.js';
import { createGracefulShutdown } from './utils/gracefulShutdown.js';
import { createWorkerRuntime } from './worker.js';
import { createApp } from './app.js';
import { idempotencyStore } from './middleware/idempotencyStore.js';

/** @typedef {import('./types/common.js').AppConfig} AppConfig */
/** @typedef {import('./types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('./types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('./types/common.js').WorkflowQueueLike} WorkflowQueueLike */

/**
 * Connect the Redis client and BullMQ queues; Redis is optional, so failure leaves them null.
 * @param {string} redisUrl
 * @param {LoggerLike} logger
 */
async function connectInfraClients(redisUrl, logger) {
  try {
    const redisClient = await createRedisClient(redisUrl, logger);
    const queues = createQueues(redisUrl);
    return { redisClient, workflowsQueue: queues.workflowsQueue, closeQueues: queues.close };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn({ err: msg }, 'Redis initial connect failed; /ready will report degraded');
    // Keep trying in the background, so /ready and rate limiting recover without a restart.
    // Queues and the in-process worker still need a restart once Redis is back.
    return {
      redisClient: createReconnectingRedisClient(redisUrl, logger),
      workflowsQueue: null,
      closeQueues: null,
    };
  }
}

/**
 * @param {string} redisUrl
 * @param {import('./realtime/socket.js').SocketServerLike} io
 * @param {LoggerLike} logger
 * @returns {Promise<RedisClientLike | null>}
 */
async function subscribeOrNull(redisUrl, io, logger) {
  try {
    return await subscribeRedisNotifications(redisUrl, io, logger);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn({ err: msg }, 'Redis notification pubsub subscription unavailable');
    return null;
  }
}

/**
 * The queue worker runs in its own process unless WORKER_IN_PROCESS is set, which the
 * free-tier deployment uses to avoid paying for a second service (render.free.yaml).
 * @param {AppConfig} config
 * @param {LoggerLike} logger
 * @param {RedisClientLike | null} redisClient
 */
function startInProcessWorker(config, logger, redisClient) {
  if (!config.WORKER_IN_PROCESS) return null;
  if (redisClient?.status !== 'ready') {
    logger.warn({}, 'WORKER_IN_PROCESS is set but Redis is unavailable; worker not started');
    return null;
  }
  const runtime = createWorkerRuntime({ config, logger, redisPublisher: redisClient });
  logger.info({}, 'In-process queue worker started (WORKER_IN_PROCESS=true)');
  return runtime;
}

/**
 * Log a promise rejection nobody handled instead of letting Node end the API process on it
 * (audit-1 F2: one failed background call must not take every request down with it).
 * @param {LoggerLike} logger
 */
function registerProcessGuards(logger) {
  process.on('unhandledRejection', (reason) => {
    logger.error(
      { err: reason instanceof Error ? reason.message : String(reason) },
      'Unhandled promise rejection'
    );
  });
}

/**
 * Idempotent schema migrations run on every start (H2: drop the org-wide Idempotency-Key index).
 * A failure is logged, not fatal: the API still works, and the next start retries.
 * @param {LoggerLike} logger
 */
async function runStartupMigrations(logger) {
  try {
    await idempotencyStore.dropLegacyIndex();
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'Startup migration failed'
    );
  }
}

/**
 * Start the API. Resolves once the HTTP server is listening.
 * @param {{
 *   config: AppConfig,
 *   logger: LoggerLike,
 *   connect?: (uri: string) => Promise<unknown>,
 *   disconnect?: () => Promise<void>,
 *   onExit?: (code: number) => void,
 *   registerSignals?: boolean
 * }} params
 */
export async function startServer({
  config,
  logger,
  connect = connectDb,
  disconnect = disconnectDb,
  onExit = (code) => process.exit(code),
  registerSignals = true,
}) {
  assertProductionSecrets(config);
  if (registerSignals) registerProcessGuards(logger);
  await connect(config.MONGO_URI);
  await runStartupMigrations(logger);
  const { redisClient, workflowsQueue, closeQueues } = await connectInfraClients(
    config.REDIS_URL,
    logger
  );

  const checkReady = createReadinessCheck({ redisClient, mlServiceUrl: config.ML_SERVICE_URL });

  const app = createApp({ config, checkReady, logger, redisClient });
  app.locals.workflowsQueue = workflowsQueue;

  const server = http.createServer(app);
  server.requestTimeout = 30000;
  server.headersTimeout = 35000;

  const io = attachSocketServer(server, config, logger);
  app.locals.io = io;
  const redisSubscriber = await subscribeOrNull(config.REDIS_URL, io, logger);
  const workerRuntime = startInProcessWorker(config, logger, redisClient);

  await new Promise((resolve) => server.listen(config.PORT, () => resolve(undefined)));
  logger.info({ port: config.PORT, env: config.NODE_ENV }, 'Backend API listening');

  const shutdown = createGracefulShutdown({
    logger,
    io,
    server,
    workerRuntime: {
      async close() {
        if (workerRuntime) await workerRuntime.close();
        if (closeQueues) await closeQueues();
      },
    },
    redisClients: [redisSubscriber, redisClient],
    disconnectDbFn: disconnect,
    onExit,
  });

  if (registerSignals) {
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  }
  return { app, server, io, workerRuntime, shutdown };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadRuntimeConfig();
  const logger = createLogger(config.LOG_LEVEL);
  startServer({ config, logger }).catch((err) => {
    logger.error({ err }, 'Failed to start backend API');
    process.exit(1);
  });
}
