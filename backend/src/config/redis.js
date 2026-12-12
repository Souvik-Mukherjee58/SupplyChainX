import Redis from 'ioredis';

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
 * @param {any} [logger]
 * @returns {Promise<any>}
 */
export async function createRedisClient(redisUrl, logger) {
  const RedisCtor = /** @type {any} */ (Redis);
  const client = new RedisCtor(redisUrl, {
    maxRetriesPerRequest: null,
    lazyConnect: true,
    retryStrategy(times) {
      if (times > 10) return null;
      return Math.min(times * 100, 2000);
    },
  });

  client.on('error', (err) => {
    if (logger) {
      logger.warn({ err: err.message }, 'Redis client error');
    }
  });

  await client.connect();
  return client;
}

/**
 * @param {any} redisClient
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
