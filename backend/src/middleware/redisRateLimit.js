// Purpose: Per-user rate limiting backed by Redis so limits hold across API replicas.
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
 *   limiter: RateLimiterMemory | RateLimiterRedis,
 *   key: string,
 *   maxPoints: number,
 *   res: ExpressResponse,
 *   exceededMessage: string
 * }} params
 */
async function enforceRateLimitKey({ limiter, key, maxPoints, res, exceededMessage }) {
  const outcome = await consumeKey(limiter, key, maxPoints);
  res.setHeader('X-RateLimit-Limit', String(outcome.limit));
  res.setHeader('X-RateLimit-Remaining', String(outcome.remaining));
  if (!outcome.allowed) {
    res.setHeader('Retry-After', String(outcome.retryAfterSeconds));
    throw new AppError(429, 'RATE_LIMIT_EXCEEDED', exceededMessage);
  }
}

/**
 * The limiter runs twice on an authenticated request: before authentication for every /api/v1
 * request, and again from `authenticate` once the user is known. Each request is charged once
 * per key (A14): the IP on the first pass, the user on the first pass that knows the user.
 * @param {{
 *   syncLimiters: () => { ipLimiter: RateLimiterMemory | RateLimiterRedis, userLimiter: RateLimiterMemory | RateLimiterRedis },
 *   maxPerIp: number,
 *   maxPerUser: number
 * }} params
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => Promise<void>}
 */
function buildRateLimitMiddleware({ syncLimiters, maxPerIp, maxPerUser }) {
  /** @type {WeakMap<object, { ip: boolean, user: boolean }>} */
  const charged = new WeakMap();
  return async (req, res, next) => {
    const { ipLimiter, userLimiter } = syncLimiters();
    const done = charged.get(req) ?? { ip: false, user: false };
    charged.set(req, done);
    try {
      if (!done.ip) {
        done.ip = true;
        await enforceRateLimitKey({
          limiter: ipLimiter,
          key: req.ip || 'unknown',
          maxPoints: maxPerIp,
          res,
          exceededMessage: 'IP rate limit exceeded. Try again shortly.',
        });
      }
      if (req.user?.userId && !done.user) {
        done.user = true;
        await enforceRateLimitKey({
          limiter: userLimiter,
          key: String(req.user.userId),
          maxPoints: maxPerUser,
          res,
          exceededMessage: 'User rate limit exceeded. Try again shortly.',
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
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

  const syncLimiters = () => {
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
    return { ipLimiter, userLimiter };
  };

  return buildRateLimitMiddleware({ syncLimiters, maxPerIp, maxPerUser });
}
