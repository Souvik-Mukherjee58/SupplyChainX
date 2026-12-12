// @ts-check
import { RateLimiterMemory, RateLimiterRedis } from 'rate-limiter-flexible';
import { AppError } from '../utils/envelope.js';

/** @typedef {import('../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * @param {{
 *   redisClient: RedisClientLike | null,
 *   keyPrefix: string,
 *   points: number,
 *   duration: number
 * }} params
 * @returns {RateLimiterMemory | RateLimiterRedis}
 */
function createLimiter({ redisClient, keyPrefix, points, duration }) {
  if (redisClient && redisClient.status === 'ready') {
    return new RateLimiterRedis({
      storeClient: redisClient,
      keyPrefix,
      points,
      duration,
      inMemoryBlockOnConsumed: points + 5,
    });
  }
  return new RateLimiterMemory({
    keyPrefix,
    points,
    duration,
  });
}

/**
 * @param {RateLimiterMemory | RateLimiterRedis} limiter
 * @param {string} key
 * @param {number} points
 * @returns {Promise<{ allowed: boolean, remaining: number, limit: number, retryAfterSeconds: number }>}
 */
async function consumeKey(limiter, key, points) {
  try {
    const res = await limiter.consume(key, 1);
    return {
      allowed: true,
      remaining: res.remainingPoints,
      limit: points,
      retryAfterSeconds: 0,
    };
  } catch (rejRes) {
    if (rejRes instanceof Error) {
      throw rejRes;
    }
    const msBeforeNext =
      rejRes && typeof rejRes === 'object' && 'msBeforeNext' in rejRes
        ? Number(/** @type {{ msBeforeNext?: number }} */ (rejRes).msBeforeNext ?? 1000)
        : 1000;
    return {
      allowed: false,
      remaining: 0,
      limit: points,
      retryAfterSeconds: Math.max(1, Math.ceil(msBeforeNext / 1000)),
    };
  }
}

/**
 * @param {{
 *   redisClient?: RedisClientLike | null | undefined,
 *   prefix?: string,
 *   windowSeconds?: number,
 *   maxPerIp?: number,
 *   maxPerUser?: number
 * }} [options]
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => Promise<void>}
 */
export function createRedisRateLimiter({
  redisClient = null,
  prefix = 'rl',
  windowSeconds = 60,
  maxPerIp = 300,
  maxPerUser = 200,
} = {}) {
  let activeRedis = Boolean(redisClient && redisClient.status === 'ready');
  let ipLimiter = createLimiter({
    redisClient,
    keyPrefix: `${prefix}:ip`,
    points: maxPerIp,
    duration: windowSeconds,
  });
  let userLimiter = createLimiter({
    redisClient,
    keyPrefix: `${prefix}:user`,
    points: maxPerUser,
    duration: windowSeconds,
  });

  const refreshLimitersIfNeeded = () => {
    const isNowReady = Boolean(redisClient && redisClient.status === 'ready');
    if (isNowReady !== activeRedis) {
      activeRedis = isNowReady;
      ipLimiter = createLimiter({
        redisClient,
        keyPrefix: `${prefix}:ip`,
        points: maxPerIp,
        duration: windowSeconds,
      });
      userLimiter = createLimiter({
        redisClient,
        keyPrefix: `${prefix}:user`,
        points: maxPerUser,
        duration: windowSeconds,
      });
    }
  };

  return async (req, res, next) => {
    refreshLimitersIfNeeded();

    try {
      const ipOutcome = await consumeKey(ipLimiter, req.ip || 'unknown', maxPerIp);
      res.setHeader('X-RateLimit-Limit', String(ipOutcome.limit));
      res.setHeader('X-RateLimit-Remaining', String(ipOutcome.remaining));

      if (!ipOutcome.allowed) {
        res.setHeader('Retry-After', String(ipOutcome.retryAfterSeconds));
        return next(
          new AppError(429, 'RATE_LIMIT_EXCEEDED', 'IP rate limit exceeded. Try again shortly.')
        );
      }

      if (req.user?.userId) {
        const userOutcome = await consumeKey(userLimiter, String(req.user.userId), maxPerUser);
        res.setHeader('X-RateLimit-Limit', String(userOutcome.limit));
        res.setHeader('X-RateLimit-Remaining', String(userOutcome.remaining));

        if (!userOutcome.allowed) {
          res.setHeader('Retry-After', String(userOutcome.retryAfterSeconds));
          return next(
            new AppError(429, 'RATE_LIMIT_EXCEEDED', 'User rate limit exceeded. Try again shortly.')
          );
        }
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}
