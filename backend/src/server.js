import { loadConfig, loadEnvFileIfPresent } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createLogger } from './config/logger.js';
import { createApp } from './app.js';

loadEnvFileIfPresent();
const config = loadConfig(process.env);
const logger = createLogger(config.LOG_LEVEL);

async function start() {
  await connectDb(config.MONGO_URI);
  const app = createApp({ config, logger });

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, 'Backend API listening');
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down gracefully');
    server.close(async () => {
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
