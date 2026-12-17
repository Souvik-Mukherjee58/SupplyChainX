// Purpose: Drains HTTP, queues and connections on SIGTERM so deploys do not drop in-flight work.
// @ts-check

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */

/**
 * @typedef {object} ClosableCallbackResource
 * @property {(cb: () => void) => void} close
 */

/**
 * @typedef {object} WorkerRuntimeClosable
 * @property {() => Promise<void>} close
 */

/**
 * @param {ClosableCallbackResource | null | undefined} resource
 * @returns {Promise<void>}
 */
async function closeCallbackResource(resource) {
  if (resource && typeof resource.close === 'function') {
    await new Promise((resolve) => resource.close(() => resolve(undefined)));
  }
}

/**
 * @param {Array<RedisClientLike | null | undefined>} redisClients
 * @returns {Promise<void>}
 */
async function closeRedisClients(redisClients) {
  for (const client of redisClients) {
    if (!client || client.status === 'end') continue;
    // quit() on a client that is not connected waits for a connection that may never come.
    if (client.status === 'ready' && typeof client.quit === 'function') {
      await client.quit().catch(() => {});
    } else if (typeof client.disconnect === 'function') {
      client.disconnect();
    }
  }
}

/**
 * @param {{
 *   io?: ClosableCallbackResource | null | undefined,
 *   server?: ClosableCallbackResource | null | undefined,
 *   workerRuntime?: WorkerRuntimeClosable | null | undefined,
 *   redisClients: Array<RedisClientLike | null | undefined>,
 *   disconnectDbFn?: (() => Promise<void>) | null | undefined
 * }} deps
 */
async function drainAllResources({ io, server, workerRuntime, redisClients, disconnectDbFn }) {
  await closeCallbackResource(io);
  await closeCallbackResource(server);
  if (workerRuntime?.close) await workerRuntime.close();
  await closeRedisClients(redisClients);
  if (disconnectDbFn) await disconnectDbFn();
}

/**
 * Creates a reusable graceful shutdown handler draining HTTP, Socket.IO, queues/worker, Redis, and Mongo.
 * @param {{
 *   logger?: LoggerLike | null | undefined,
 *   io?: ClosableCallbackResource | null | undefined,
 *   server?: ClosableCallbackResource | null | undefined,
 *   workerRuntime?: WorkerRuntimeClosable | null | undefined,
 *   redisClients?: Array<RedisClientLike | null | undefined>,
 *   disconnectDbFn?: (() => Promise<void>) | null | undefined,
 *   timeoutMs?: number,
 *   onExit?: (code: number) => void
 * }} [deps]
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

  /**
   * @param {string} [signal]
   * @returns {Promise<void>}
   */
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
      const msg = err instanceof Error ? err.message : String(err);
      logger?.error({ err: msg }, 'Error during graceful shutdown');
      clearTimeout(forceTimer);
      onExit(1);
    }
  };
}
