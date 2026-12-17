// Purpose: Prove WORKER_IN_PROCESS=true makes the API process consume queue jobs itself, with a real Redis.
import { describe, expect, it } from 'vitest';
import { ProcessedJob } from '../../src/queues/models.js';
import { loadConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { startServer } from '../../src/server.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

describe('API with WORKER_IN_PROCESS', () => {
  it('starts the queue worker in the API process and processes a job end to end', async () => {
    const config = {
      ...loadConfig({ ...process.env, REDIS_URL, WORKER_IN_PROCESS: 'true' }),
      PORT: 0,
    };
    const handle = await startServer({
      config,
      logger: createLogger('silent'),
      connect: async () => {},
      disconnect: async () => {},
      onExit: () => {},
      registerSignals: false,
    });
    try {
      expect(handle.workerRuntime).not.toBeNull();
      const key = `in-process-${Date.now()}`;
      await handle.workerRuntime?.workflowsQueue.add('test.echo', {
        orgId: '64b000000000000000000001',
        idempotencyKey: key,
      });
      const deadline = Date.now() + 15000;
      let processed = 0;
      while (Date.now() < deadline && processed === 0) {
        processed = await ProcessedJob.countDocuments({ idempotencyKey: key });
        if (processed === 0) await new Promise((r) => setTimeout(r, 150));
      }
      expect(processed).toBe(1);
    } finally {
      await handle.shutdown('SIGTERM');
    }
  }, 30000);

  it('without the flag the API process does not consume jobs', async () => {
    const config = {
      ...loadConfig({ ...process.env, REDIS_URL, WORKER_IN_PROCESS: 'false' }),
      PORT: 0,
    };
    const handle = await startServer({
      config,
      logger: createLogger('silent'),
      connect: async () => {},
      disconnect: async () => {},
      onExit: () => {},
      registerSignals: false,
    });
    try {
      expect(handle.workerRuntime).toBeNull();
    } finally {
      await handle.shutdown('SIGTERM');
    }
  }, 30000);
});
