// Purpose: The worker process start-up path with a real Redis: connects, publishes over pub/sub, consumes, and drains cleanly on shutdown.
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { ProcessedJob } from '../../src/queues/models.js';
import { startWorker } from '../../src/worker.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

describe('startWorker', () => {
  it('starts with a ready publisher, processes a job, and exits 0 after draining', async () => {
    const connect = vi.fn(async () => {});
    const disconnect = vi.fn(async () => {});
    const onExit = vi.fn();
    const { runtime, shutdown, redisPublisher } = await startWorker({
      config: loadConfig({ ...process.env, REDIS_URL }),
      logger: createLogger('silent'),
      connect,
      disconnect,
      onExit,
      registerSignals: false,
    });
    expect(connect).toHaveBeenCalledWith(process.env.MONGO_URI);
    expect(redisPublisher?.status).toBe('ready');

    const key = `start-worker-${Date.now()}`;
    await runtime.workflowsQueue.add('test.echo', {
      orgId: '64b000000000000000000002',
      idempotencyKey: key,
    });
    const deadline = Date.now() + 15000;
    let done = 0;
    while (done === 0 && Date.now() < deadline) {
      done = await ProcessedJob.countDocuments({ idempotencyKey: key });
      if (done === 0) await new Promise((r) => setTimeout(r, 150));
    }
    expect(done).toBe(1);

    await shutdown('SIGTERM');
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(0);
    // quit() resolves on the server's OK; the client reaches 'end' once the socket has closed.
    const closeBy = Date.now() + 3000;
    while (redisPublisher?.status !== 'end' && Date.now() < closeBy) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(redisPublisher?.status).toBe('end');
  }, 30000);
});
