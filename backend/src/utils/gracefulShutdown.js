// @ts-check
async function closeCallbackResource(resource) {
  if (resource && typeof resource.close === 'function') {
    await new Promise((resolve) => resource.close(() => resolve(undefined)));
  }
}

async function closeRedisClients(redisClients) {
  for (const client of redisClients) {
    if (client?.status !== 'end' && typeof client?.quit === 'function') {
      await client.quit().catch(() => {});
    }
  }
}

async function drainAllResources({ io, server, workerRuntime, redisClients, disconnectDbFn }) {
  await closeCallbackResource(io);
  await closeCallbackResource(server);
  if (workerRuntime?.close) await workerRuntime.close();
  await closeRedisClients(redisClients);
  if (disconnectDbFn) await disconnectDbFn();
}

/**
 * Creates a reusable graceful shutdown handler draining HTTP, Socket.IO, queues/worker, Redis, and Mongo.
 * @param {{ logger?: any, io?: any, server?: any, workerRuntime?: any, redisClients?: any[], disconnectDbFn?: () => Promise<any>, timeoutMs?: number, onExit?: (code: number) => void }} deps
 */
export function createGracefulShutdown({
  logger = null,
  io = null,
  server = null,
  workerRuntime = null,
  redisClients = [],
  disconnectDbFn = null,
  timeoutMs = 10000,
  onExit = (code) => process.exit(code),
} = {}) {
  let shuttingDown = false;

  return async function shutdown(signal = 'SIGTERM') {
    if (shuttingDown) return;
    shuttingDown = true;
    logger?.info({ signal }, 'Graceful shutdown started');

    const forceTimer = setTimeout(() => {
      logger?.error({ timeoutMs }, 'Graceful shutdown timed out; forcing exit');
      onExit(1);
    }, timeoutMs);
    forceTimer.unref?.();

    try {
      await drainAllResources({ io, server, workerRuntime, redisClients, disconnectDbFn });
      clearTimeout(forceTimer);
      onExit(0);
    } catch (err) {
      logger?.error({ err: err?.message }, 'Error during graceful shutdown');
      clearTimeout(forceTimer);
      onExit(1);
    }
  };
}
