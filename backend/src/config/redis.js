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
 * @param {string} redisUrl
 * @param {LoggerLike | null} [logger]
 * @returns {Promise<RedisClientLike>}
 */
export async function createRedisClient(redisUrl, logger = null) {
  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    /** @param {number} times */
    retryStrategy(times) {
      if (times > 10) return null;
      return Math.min(times * 100, 2000);
    },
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
