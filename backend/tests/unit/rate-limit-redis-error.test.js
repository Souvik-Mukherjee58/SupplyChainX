// Purpose: J5 / audit-1 F13. When Redis answers the rate limiter with an error while the client still reports `ready` (a READONLY or OOM reply during a failover), requests are limited in memory instead of failing with 500.
import { describe, expect, it } from 'vitest';
import { createIpRateLimit, createRedisRateLimiter } from '../../src/middleware/redisRateLimit.js';

/** A client that says it is ready but rejects every command, as Redis does mid-failover. */
function failingRedis() {
  const fail = () =>
    Promise.reject(new Error('READONLY You cannot write against a read only replica.'));
  return new Proxy(
    { status: 'ready' },
    {
      get(target, prop) {
        if (prop === 'status') return 'ready';
        if (prop === 'then') return undefined;
        if (prop in target) return /** @type {any} */ (target)[prop];
        return (/** @type {any[]} */ ...args) => {
          const cb = args.at(-1);
          if (typeof cb === 'function') {
            cb(new Error('READONLY You cannot write against a read only replica.'));
            return undefined;
          }
          // The limiter also fires commands it does not await; mark them handled.
          const pending = fail();
          pending.catch(() => undefined);
          return pending;
        };
      },
    }
  );
}

function fakeRes() {
  /** @type {Record<string, string>} */
  const headers = {};
  return {
    headers,
    setHeader: (/** @type {string} */ k, /** @type {string} */ v) => (headers[k] = v),
  };
}

/** @param {(req: any, res: any, next: (err?: unknown) => void) => Promise<void>} mw */
async function run(mw) {
  /** @type {unknown} */
  let error = 'not called';
  await mw({ ip: '203.0.113.9', path: '/api/v1/products' }, fakeRes(), (err) => {
    error = err;
  });
  return error;
}

describe('rate limiter when Redis replies with errors (F13)', () => {
  it('the API limiter falls back to memory: requests pass, then the limit still applies', async () => {
    const mw = createRedisRateLimiter({
      redisClient: /** @type {any} */ (failingRedis()),
      maxPerIp: 2,
      maxPerUser: 2,
    });
    expect(await run(mw)).toBeUndefined();
    expect(await run(mw)).toBeUndefined();
    const third = /** @type {any} */ (await run(mw));
    expect(third?.statusCode).toBe(429);
  });

  it('the auth limiter falls back to memory too', async () => {
    const mw = createIpRateLimit({
      redisClient: /** @type {any} */ (failingRedis()),
      prefix: 'f13',
      points: 1,
      windowSeconds: 60,
      message: 'Too many attempts',
    });
    expect(await run(mw)).toBeUndefined();
    expect(/** @type {any} */ (await run(mw))?.statusCode).toBe(429);
  });
});
