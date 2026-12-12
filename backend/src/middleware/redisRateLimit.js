import { RateLimiterMemory, RateLimiterRedis } from 'rate-limiter-flexible';
import { AppError } from '../utils/envelope.js';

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
    return {
      allowed: false,
      remaining: 0,
      limit: points,
      retryAfterSeconds: Math.max(1, Math.ceil((rejRes.msBeforeNext || 1000) / 1000)),
    };
  }
}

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
