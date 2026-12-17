// Purpose: The Redis client must keep reconnecting through an outage of any length, with a capped backoff.
import { describe, expect, it } from 'vitest';
import { redisRetryDelay } from '../../src/config/redis.js';

describe('redisRetryDelay', () => {
  it('never gives up, so the API recovers after a long Redis outage', () => {
    for (const attempt of [1, 10, 11, 50, 1000]) {
      expect(redisRetryDelay(attempt)).toEqual(expect.any(Number));
    }
  });

  it('backs off from 200 ms and caps at 5 s', () => {
    expect(redisRetryDelay(1)).toBe(200);
    expect(redisRetryDelay(5)).toBe(1000);
    expect(redisRetryDelay(25)).toBe(5000);
    expect(redisRetryDelay(1000)).toBe(5000);
  });
});
