// Purpose: overnight-6 P1 (ADR-052) on a real Redis 7: the last-known summary's compare-and-set keeps the later-started summary, the recompute lock admits one holder and is released only by it, and under writes two API instances serve the last-known summary while one of them recomputes.
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRedisClient } from '../../src/config/redis.js';
import { invalidateDashboardCache } from '../../src/modules/dashboard/cache.js';
import {
  acquireRecomputeLock,
  readLastKnownSummary,
  releaseRecomputeLock,
  storeLastKnownSummary,
} from '../../src/modules/dashboard/lastKnown.js';
import { dashboardRepository } from '../../src/modules/dashboard/repository.js';
import { dashboardService } from '../../src/modules/dashboard/service.js';

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';

afterEach(() => vi.restoreAllMocks());

/** @param {(redis: any) => Promise<void>} run */
async function withRedis(run) {
  const redis = await createRedisClient(REDIS_URL);
  try {
    await run(redis);
  } finally {
    await redis.quit();
  }
}

describe('dashboard last-known summary on Redis (ADR-052)', () => {
  it('keeps the later-started summary whatever order the write-backs land in', () =>
    withRedis(async (redis) => {
      const orgId = new mongoose.Types.ObjectId();
      const at = (/** @type {number} */ startedAt, /** @type {string} */ v) =>
        storeLastKnownSummary(redis, { orgId, months: 6, startedAt }, { v });
      expect(await at(2000, 'newer')).toBe(true);
      expect(await at(1000, 'older')).toBe(false);
      expect(await at(2000, 'same start')).toBe(false);
      expect(await at(3000, 'newest')).toBe(true);
      expect(await readLastKnownSummary(redis, { orgId, months: 6 })).toEqual({
        startedAt: 3000,
        summary: { v: 'newest' },
      });
      expect(await redis.pttl(`scx:dash-last:${orgId}`)).toBeGreaterThan(5000);
    }));

  it('admits one lock holder, and only the holder releases it', () =>
    withRedis(async (redis) => {
      const params = { orgId: new mongoose.Types.ObjectId(), months: 6 };
      const first = await acquireRecomputeLock(redis, params);
      expect(first.state).toBe('acquired');
      expect((await acquireRecomputeLock(redis, params)).state).toBe('held');
      await releaseRecomputeLock(redis, { ...params, token: crypto.randomUUID() });
      expect((await acquireRecomputeLock(redis, params)).state).toBe('held');
      if (first.state === 'acquired') {
        await releaseRecomputeLock(redis, { ...params, token: first.token });
      }
      expect((await acquireRecomputeLock(redis, params)).state).toBe('acquired');
    }));

  it('under a write, two instances serve the last-known summary and one recomputes', () =>
    withRedis(async (redis) => {
      const orgId = new mongoose.Types.ObjectId();
      /** @type {(v: unknown) => void} */
      let finish = () => {};
      const aggregate = vi
        .spyOn(dashboardRepository, 'aggregateSummary')
        .mockResolvedValueOnce(/** @type {any} */ ({ v: 1 }))
        .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      const other = await createRedisClient(REDIS_URL);
      try {
        const get = (/** @type {any} */ client) =>
          dashboardService.getSummary({ orgId, months: 6, redisClient: client });
        expect(await get(redis)).toEqual({ v: 1 });
        await invalidateDashboardCache(redis, orgId);
        const reads = await Promise.all([get(redis), get(other), get(redis), get(other)]);
        expect(reads).toEqual(Array(4).fill({ v: 1 }));
        expect(aggregate).toHaveBeenCalledTimes(2);
        finish({ v: 2 });
        await vi.waitFor(async () => expect(await get(other)).toEqual({ v: 2 }));
      } finally {
        await other.quit();
      }
    }));
});
