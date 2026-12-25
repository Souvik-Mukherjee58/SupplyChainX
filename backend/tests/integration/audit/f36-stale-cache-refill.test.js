// Purpose: J5 / audit-1 F36. A cache is never refilled with data read before an invalidation: a dashboard summary computed while a mutation invalidated the cache is not written back, and a token state read while the user's state was invalidated is not cached.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authRepository } from '../../../src/modules/auth/repository.js';
import {
  clearTokenStateCache,
  getTokenState,
  invalidateTokenState,
  tokenStateCacheStats,
} from '../../../src/modules/auth/tokenVersionService.js';
import { invalidateDashboardCache } from '../../../src/modules/dashboard/cache.js';
import { dashboardRepository } from '../../../src/modules/dashboard/repository.js';
import { dashboardService } from '../../../src/modules/dashboard/service.js';

afterEach(() => {
  vi.restoreAllMocks();
  clearTokenStateCache();
});

/** A Redis double with the hash commands the dashboard cache uses. */
function fakeRedis() {
  /** @type {Map<string, Map<string, string>>} */
  const store = new Map();
  return {
    status: 'ready',
    async hget(/** @type {string} */ key, /** @type {string} */ field) {
      return store.get(key)?.get(field) ?? null;
    },
    async hset(
      /** @type {string} */ key,
      /** @type {string} */ field,
      /** @type {string} */ value
    ) {
      if (!store.has(key)) store.set(key, new Map());
      store.get(key)?.set(field, value);
      return 1;
    },
    async expire() {
      return 1;
    },
    async del(/** @type {string} */ key) {
      store.delete(key);
      return 1;
    },
  };
}

describe('no stale cache refill (F36)', () => {
  it('a dashboard summary computed across an invalidation is not cached', async () => {
    const redisClient = /** @type {any} */ (fakeRedis());
    const orgId = new mongoose.Types.ObjectId();
    let version = 1;
    vi.spyOn(dashboardRepository, 'aggregateSummary').mockImplementation(async () => {
      const seen = version;
      if (seen === 1) {
        // A stock movement commits and invalidates while this summary is being computed.
        version = 2;
        await invalidateDashboardCache(redisClient, orgId);
      }
      return /** @type {any} */ ({ version: seen });
    });
    expect(await dashboardService.getSummary({ orgId, months: 6, redisClient })).toEqual({
      version: 1,
    });
    expect(await dashboardService.getSummary({ orgId, months: 6, redisClient })).toEqual({
      version: 2,
    });
  });

  it('a token state read while the user was invalidated is not cached', async () => {
    const userId = new mongoose.Types.ObjectId();
    const orgId = new mongoose.Types.ObjectId();
    let tokenVersion = 1;
    const read = vi.spyOn(authRepository, 'findTokenState').mockImplementation(async () => {
      const seen = tokenVersion;
      if (seen === 1) {
        // The user's sessions are revoked while this read is in flight.
        tokenVersion = 2;
        invalidateTokenState(userId);
      }
      return { tokenVersion: seen, isActive: true };
    });
    expect((await getTokenState({ userId, orgId }))?.tokenVersion).toBe(1);
    expect((await getTokenState({ userId, orgId }))?.tokenVersion).toBe(2);
    expect(read).toHaveBeenCalledTimes(2);
    // The second read was cached: a third is a hit.
    await getTokenState({ userId, orgId });
    expect(read).toHaveBeenCalledTimes(2);
    expect(tokenStateCacheStats()).toMatchObject({ size: 1 });
  });
});
