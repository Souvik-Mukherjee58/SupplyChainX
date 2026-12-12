import http from 'node:http';
import { loadConfig, loadEnvFileIfPresent } from './config/env.js';
import { checkDbReady, connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { checkRedisReady, createRedisClient } from './config/redis.js';
import { attachSocketServer, subscribeRedisNotifications } from './realtime/socket.js';
import { createApp } from './app.js';

loadEnvFileIfPresent();
const config = loadConfig(process.env);
const logger = createLogger(config.LOG_LEVEL);

async function start() {
  await connectDb(config.MONGO_URI);

  let redisClient = null;
  try {
    redisClient = await createRedisClient(config.REDIS_URL, logger);
  } catch (err) {
    logger.warn({ err: err.message }, 'Redis initial connect failed; /ready will report degraded');
  }

  const checkReady = async () => {
    const checks = await checkDbReady();
    const redis = await checkRedisReady(redisClient);
    return { ...checks, redis };
  };

  const app = createApp({ config, checkReady, logger, redisClient });
  const server = http.createServer(app);
  const io = attachSocketServer(server, config, logger);
  app.locals.io = io;

  let redisSubscriber = null;
  try {
    redisSubscriber = await subscribeRedisNotifications(config.REDIS_URL, io, logger);
  } catch (err) {
    logger.warn({ err: err.message }, 'Redis notification pubsub subscription unavailable');
  }

  server.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, 'Backend API listening');
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down gracefully');
    await new Promise((resolve) => io.close(resolve));
    server.close(async () => {
      if (redisSubscriber && redisSubscriber.status !== 'end') await redisSubscriber.quit();
      if (redisClient && redisClient.status !== 'end') await redisClient.quit();
      await disconnectDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  logger.error({ err }, 'Failed to start backend API');
  process.exit(1);
});
