import http from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../src/config/env.js';
import { attachSocketServer } from '../src/realtime/socket.js';
import { runOutboxEventsInline } from '../src/workflows/outboxRunner.js';
import { createApp } from '../src/app.js';

async function startE2eBackend() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: '4000',
    LOG_LEVEL: 'warn',
    MONGO_URI: replSet.getUri(),
    JWT_ACCESS_SECRET: 'e2e-access-secret-minimum-32-chars-long',
    JWT_REFRESH_SECRET: 'e2e-refresh-secret-minimum-32-chars-long',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL_DAYS: '7',
    CORS_ORIGIN: 'http://localhost:5173',
    ML_SERVICE_URL: 'http://localhost:8000',
    ML_INTERNAL_TOKEN: 'e2e-ml-internal-token',
  };

  const config = loadConfig(env);
  await mongoose.connect(config.MONGO_URI);

  let io = null;
  const app = createApp({
    config,
    authRateLimitMax: 100,
    onOutboxEvents: async (events) => {
      await runOutboxEventsInline({ outboxEvents: events, config, io });
    },
  });

  const server = http.createServer(app);
  io = attachSocketServer(server, config);
  app.locals.io = io;

  server.listen(4000, () => {
    process.stdout.write('E2E Backend listening on http://localhost:4000\n');
  });

  const shutdown = async () => {
    await new Promise((resolve) => io.close(resolve));
    server.close();
    await mongoose.disconnect();
    await replSet.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startE2eBackend().catch((err) => {
  console.error(err);
  process.exit(1);
});
