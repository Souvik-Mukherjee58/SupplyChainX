// Purpose: API process entry point: load config, connect dependencies, start HTTP, and shut down gracefully.
// @ts-check
import http from 'node:http';
import { loadRuntimeConfig } from './config/env.js';
import { checkDbReady, connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { checkRedisReady, createRedisClient } from './config/redis.js';
import { createQueues } from './queues/queues.js';
import { attachSocketServer, subscribeRedisNotifications } from './realtime/socket.js';
import { checkMlReady } from './utils/httpFetch.js';
import { createGracefulShutdown } from './utils/gracefulShutdown.js';
import { createApp } from './app.js';

/** @typedef {import('./types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('./types/common.js').WorkflowQueueLike} WorkflowQueueLike */

const config = loadRuntimeConfig();
const logger = createLogger(config.LOG_LEVEL);

/**
 * Connect Redis client and initialize BullMQ queues gracefully if Redis is available.
 * @param {string} redisUrl
 */
async function connectInfraClients(redisUrl) {
  /** @type {RedisClientLike | null} */
  let redisClient = null;
  /** @type {WorkflowQueueLike | null} */
  let workflowsQueue = null;
  /** @type {(() => Promise<void>) | null} */
  let closeQueues = null;
  try {
    redisClient = await createRedisClient(redisUrl, logger);
    const queues = createQueues(redisUrl);
    workflowsQueue = queues.workflowsQueue;
    closeQueues = queues.close;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn({ err: msg }, 'Redis initial connect failed; /ready will report degraded');
  }
  return { redisClient, workflowsQueue, closeQueues };
}

async function start() {
  await connectDb(config.MONGO_URI);
  const { redisClient, workflowsQueue, closeQueues } = await connectInfraClients(config.REDIS_URL);

  const checkReady = async () => ({
    ...(await checkDbReady()),
    redis: await checkRedisReady(redisClient),
    ml: await checkMlReady(config.ML_SERVICE_URL, globalThis.fetch, 1500),
  });

  const app = createApp({ config, checkReady, logger, redisClient });
  app.locals.workflowsQueue = workflowsQueue;

  const server = http.createServer(app);
  server.requestTimeout = 30000;
  server.headersTimeout = 35000;

  const io = attachSocketServer(server, config, logger);
  app.locals.io = io;

  /** @type {RedisClientLike | null} */
  let redisSubscriber = null;
  try {
    redisSubscriber = await subscribeRedisNotifications(config.REDIS_URL, io, logger);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn({ err: msg }, 'Redis notification pubsub subscription unavailable');
  }

  server.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, 'Backend API listening');
  });

  const shutdown = createGracefulShutdown({
    logger,
    io,
    server,
    workerRuntime: closeQueues ? { close: closeQueues } : null,
    redisClients: [redisSubscriber, redisClient],
    disconnectDbFn: disconnectDb,
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  logger.error({ err }, 'Failed to start backend API');
  process.exit(1);
});
