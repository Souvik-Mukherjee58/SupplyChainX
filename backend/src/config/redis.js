// Purpose: Redis client factory and readiness probe; Redis is optional, so callers must tolerate a missing client.
// @ts-check
import { Redis } from 'ioredis';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */

/**
 * @param {string} redisUrl
 */
export function parseRedisUrl(redisUrl) {
  const parsed = new URL(redisUrl);
  const dbPath = parsed.pathname && parsed.pathname.length > 1 ? parsed.pathname.slice(1) : '0';
  const db = Number.parseInt(dbPath, 10);

  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isNaN(db) ? 0 : db,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

/**
 * Reconnect delay for the nth attempt: 200 ms steps capped at 5 s, and never null. Returning null
 * would make ioredis stop for good, so the API stayed degraded after any outage longer than a few
 * seconds until it was restarted.
 * @param {number} times
 * @returns {number}
 */
export function redisRetryDelay(times) {
  return Math.min(times * 200, 5000);
}

/**
 * @param {string} redisUrl
 * @param {LoggerLike | null} [logger]
 * @returns {Promise<RedisClientLike>}
 */
export async function createRedisClient(redisUrl, logger = null) {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    retryStrategy: redisRetryDelay,
  });

  client.on('error', (/** @type {Error} */ err) => {
    if (logger) {
      logger.warn({ err: err.message }, 'Redis client error');
    }
  });

  await client.connect();
  return client;
}

/**
 * A client that connects in the background and keeps reconnecting. Used when the first connect
 * failed, so the API recovers on its own once Redis is reachable instead of needing a restart.
 * @param {string} redisUrl
 * @param {LoggerLike | null} [logger]
 * @returns {RedisClientLike}
 */
export function createReconnectingRedisClient(redisUrl, logger = null) {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    retryStrategy: redisRetryDelay,
  });
  client.on('error', (/** @type {Error} */ err) => {
    logger?.warn({ err: err.message }, 'Redis client error');
  });
  return client;
}

/**
 * @param {RedisClientLike | null | undefined} redisClient
 * @returns {Promise<'up'>}
 */
export async function checkRedisReady(redisClient) {
  if (!redisClient || redisClient.status !== 'ready') {
    throw new Error('Redis is not connected');
  }
  const pong = await redisClient.ping();
  if (pong !== 'PONG') {
    throw new Error(`Unexpected Redis PING response: ${pong}`);
  }
  return 'up';
}
