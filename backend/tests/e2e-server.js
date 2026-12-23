import http from 'node:http';
import express from 'express';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { loadConfig } from '../src/config/env.js';
import { attachSocketServer } from '../src/realtime/socket.js';
import { runOutboxEventsInline } from '../src/workflows/outboxRunner.js';
import { DeadLetterRecord } from '../src/queues/models.js';
import { createApp } from '../src/app.js';

async function startE2eBackend() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: process.env['E2E_API_PORT'] || '4000',
    LOG_LEVEL: 'warn',
    MONGO_URI: replSet.getUri(),
    JWT_ACCESS_SECRET: 'e2e-access-secret-minimum-32-chars-long',
    JWT_REFRESH_SECRET: 'e2e-refresh-secret-minimum-32-chars-long',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL_DAYS: '7',
    CORS_ORIGIN: process.env['E2E_WEB_ORIGIN'] || 'http://localhost:5173',
    ML_SERVICE_URL: process.env['E2E_ML_URL'] || 'http://localhost:8000',
    ML_INTERNAL_TOKEN: 'e2e-ml-internal-token',
  };

  const config = loadConfig(env);
  await mongoose.connect(config.MONGO_URI);

  let io = null;
  const app = createApp({
    config,
    authRateLimitMax: 1000,
    // E2E_API_RATE_LIMIT lets the fuzzer (scripts/fuzz/fuzz-api.mjs) send more than one window allows.
    apiRateLimitPerIp: Number(process.env['E2E_API_RATE_LIMIT'] || 10000),
    apiRateLimitPerUser: Number(process.env['E2E_API_RATE_LIMIT'] || 10000),
    onOutboxEvents: async (events) => {
      await runOutboxEventsInline({ outboxEvents: events, config, io });
    },
  });

  const root = express();
  // Readiness probe only this server answers, so Playwright never mistakes another API for it.
  root.get('/api/v1/__e2e/ping', (_req, res) => res.json({ e2e: true }));
  // Test-only: the public API stamps movements "now", so forecast history spanning weeks cannot be
  // made through it. This spreads a product's existing issue movements back one week apart
  // (newest stays now), changing only createdAt. Raw collection, because Mongoose treats
  // createdAt as immutable.
  root.post('/api/v1/__e2e/age-issue-history', express.json(), async (req, res, next) => {
    try {
      const { orgId, productId } = req.body || {};
      const movements = mongoose.connection.collection('stockmovements');
      const issues = await movements
        .find({
          orgId: new mongoose.Types.ObjectId(orgId),
          productId: new mongoose.Types.ObjectId(productId),
          type: 'issue',
        })
        .sort({ createdAt: -1 })
        .toArray();
      const weekMs = 7 * 86400 * 1000;
      await Promise.all(
        issues.map((m, i) =>
          movements.updateOne(
            { _id: m._id },
            { $set: { createdAt: new Date(Date.now() - i * weekMs) } }
          )
        )
      );
      res.status(200).json({ success: true, data: { aged: issues.length } });
    } catch (err) {
      next(err);
    }
  });
  root.post('/api/v1/__e2e/seed-dlq', express.json(), async (req, res, next) => {
    try {
      const {
        orgId,
        jobName = 'test.echo',
        errorMessage = 'Simulated DLQ E2E failure',
      } = req.body || {};
      const record = await DeadLetterRecord.create({
        orgId: new mongoose.Types.ObjectId(orgId),
        queueName: 'supplychainx-workflows',
        jobName,
        jobId: `e2e-dlq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        idempotencyKey: `e2e-dlq-key-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        payload: { payload: { test: true } },
        attemptsMade: 3,
        errorMessage,
        status: 'PENDING',
      });
      res.status(201).json({ success: true, data: record });
    } catch (err) {
      next(err);
    }
  });
  root.use(app);

  const server = http.createServer(root);
  io = attachSocketServer(server, config);
  app.locals.io = io;

  server.listen(config.PORT, () => {
    process.stdout.write(`E2E Backend listening on http://localhost:${config.PORT}\n`);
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
