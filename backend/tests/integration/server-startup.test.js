// Purpose: Prove the API entry point starts, reports Redis as degraded rather than crashing when Redis is unreachable, and shuts down cleanly.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { startServer } from '../../src/server.js';

/** @type {Array<() => Promise<void>>} */
const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.();
});

/** @param {Record<string, string>} env */
async function boot(env = {}) {
  const loaded = loadConfig({
    ...process.env,
    REDIS_URL: 'redis://127.0.0.1:1',
    ML_SERVICE_URL: 'http://127.0.0.1:1',
    ...env,
  });
  // PORT must be positive in real config; 0 here lets the OS pick a free port.
  const config = { ...loaded, PORT: 0 };
  const logger = createLogger('silent');
  const warn = vi.spyOn(logger, 'warn');
  const connect = vi.fn(async () => {});
  const disconnect = vi.fn(async () => {});
  const onExit = vi.fn();
  const handle = await startServer({
    config,
    logger,
    connect,
    disconnect,
    onExit,
    registerSignals: false,
  });
  let closed = false;
  const shutdown = async () => {
    if (!closed) {
      closed = true;
      await handle.shutdown('SIGTERM');
    }
  };
  cleanups.push(shutdown);
  const address = handle.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { handle, port, warn, connect, disconnect, onExit, shutdown };
}

describe('startServer', () => {
  it('listens, serves /health, reports Redis down on /ready, and drains on shutdown', async () => {
    const { handle, port, warn, connect, disconnect, onExit, shutdown } = await boot();
    expect(connect).toHaveBeenCalledWith(expect.any(String));
    expect(port).toBeGreaterThan(0);
    expect(handle.workerRuntime).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(String) }),
      'Redis initial connect failed; /ready will report degraded'
    );
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(String) }),
      'Redis notification pubsub subscription unavailable'
    );

    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(200);
    const ready = await fetch(`http://127.0.0.1:${port}/ready`);
    expect(ready.status).toBe(503);

    await shutdown();
    expect(handle.server.listening).toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(0);
  }, 30000);

  it('does not start an in-process worker without Redis, and says why', async () => {
    const { handle, warn } = await boot({ WORKER_IN_PROCESS: 'true' });
    expect(handle.workerRuntime).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      {},
      'WORKER_IN_PROCESS is set but Redis is unavailable; worker not started'
    );
  }, 30000);
});

describe('WORKER_IN_PROCESS config', () => {
  it('defaults to false and accepts only true or false', () => {
    const base = { ...process.env };
    delete base['WORKER_IN_PROCESS'];
    expect(loadConfig(base).WORKER_IN_PROCESS).toBe(false);
    expect(loadConfig({ ...base, WORKER_IN_PROCESS: 'true' }).WORKER_IN_PROCESS).toBe(true);
    expect(loadConfig({ ...base, WORKER_IN_PROCESS: 'false' }).WORKER_IN_PROCESS).toBe(false);
    expect(() => loadConfig({ ...base, WORKER_IN_PROCESS: 'yes' })).toThrow();
  });
});
