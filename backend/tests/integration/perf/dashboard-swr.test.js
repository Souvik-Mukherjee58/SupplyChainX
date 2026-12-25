// Purpose: overnight-6 P1 (ADR-052). Under steady writes the dashboard is served from the last-known summary while it is younger than 5 s, recomputed by one caller at a time; a summary older than the bound is never served; a summary computed across a write never enters the fresh cache; and a stale write-back never replaces a newer summary.
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateDashboardCache } from '../../../src/modules/dashboard/cache.js';
import {
  readLastKnownSummary,
  storeLastKnownSummary,
} from '../../../src/modules/dashboard/lastKnown.js';
import { dashboardRepository } from '../../../src/modules/dashboard/repository.js';
import { dashboardService } from '../../../src/modules/dashboard/service.js';
import { fakeRedis } from './fakeDashboardRedis.js';

let now = 1_800_000_000_000;
beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

/** @template T */
function deferred() {
  /** @type {(v: T) => void} */
  let resolve = () => {};
  /** @type {Promise<T>} */
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Aggregations answer in order: a value, or a promise the test settles. */
function aggregations(/** @type {Array<unknown>} */ ...answers) {
  return vi
    .spyOn(dashboardRepository, 'aggregateSummary')
    .mockImplementation(async () => /** @type {any} */ (await answers.shift()));
}

function setup() {
  const redisClient = /** @type {any} */ (fakeRedis());
  const orgId = new mongoose.Types.ObjectId();
  const get = () => dashboardService.getSummary({ orgId, months: 6, redisClient });
  return { redisClient, orgId, get };
}

describe('dashboard under steady writes (ADR-052)', () => {
  it('serves the last-known summary after a write and recomputes it once, in the background', async () => {
    const { redisClient, orgId, get } = setup();
    const slow = deferred();
    const aggregate = aggregations({ v: 1 }, slow.promise);
    expect(await get()).toEqual({ v: 1 });
    await invalidateDashboardCache(redisClient, orgId);
    now += 1000;
    const reads = await Promise.all([get(), get(), get(), get(), get()]);
    expect(reads).toEqual(Array(5).fill({ v: 1 }));
    expect(aggregate).toHaveBeenCalledTimes(2);
    slow.resolve({ v: 2 });
    await vi.waitFor(async () => expect(await get()).toEqual({ v: 2 }));
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it('returns the recomputed summary when it is ready within the wait budget', async () => {
    const { redisClient, orgId, get } = setup();
    aggregations({ v: 1 }, { v: 2 });
    await get();
    await invalidateDashboardCache(redisClient, orgId);
    expect(await get()).toEqual({ v: 2 });
  });

  it('never serves a summary whose computation started more than 5 s ago', async () => {
    const { redisClient, orgId, get } = setup();
    const slow = deferred();
    aggregations({ v: 1 }, slow.promise);
    await get();
    await invalidateDashboardCache(redisClient, orgId);
    now += 5001;
    const read = get();
    setTimeout(() => slow.resolve({ v: 2 }), 200);
    expect(await read).toEqual({ v: 2 });
  });

  it('serves a failed recomputation as the last-known summary and frees the lock', async () => {
    const { redisClient, orgId, get } = setup();
    aggregations({ v: 1 }, Promise.reject(new Error('mongo blip')), { v: 3 });
    await get();
    await invalidateDashboardCache(redisClient, orgId);
    expect(await get()).toEqual({ v: 1 });
    expect(await get()).toEqual({ v: 3 });
  });

  it('a write during a recomputation keeps its result out of the fresh cache', async () => {
    const { redisClient, orgId, get } = setup();
    const slow = deferred();
    aggregations({ v: 1 }, slow.promise);
    await get();
    await invalidateDashboardCache(redisClient, orgId);
    now += 1000;
    const startedAt = now;
    await get();
    await invalidateDashboardCache(redisClient, orgId);
    slow.resolve({ v: 2 });
    await vi.waitFor(async () =>
      expect(await readLastKnownSummary(redisClient, { orgId, months: 6 })).toEqual({
        startedAt,
        summary: { v: 2 },
      })
    );
    expect(redisClient.field(`scx:dash:${orgId}`, '6')).toBeNull();
  });

  it('a write landing between the generation check and the write-back still empties the fresh cache', async () => {
    const { redisClient, orgId, get } = setup();
    aggregations({ v: 1 });
    // The write's invalidation runs right after the write-back checked the generation.
    redisClient.afterHget(`scx:dash-gen:${orgId}`, 2, () =>
      invalidateDashboardCache(redisClient, orgId)
    );
    await get();
    expect(redisClient.field(`scx:dash:${orgId}`, '6')).toBeNull();
  });

  it('a stale write-back never replaces a newer summary', async () => {
    const { redisClient, orgId } = setup();
    const at = (/** @type {number} */ startedAt, /** @type {string} */ v) =>
      storeLastKnownSummary(redisClient, { orgId, months: 6, startedAt }, { v });
    expect(await at(2000, 'newer')).toBe(true);
    expect(await at(1000, 'older')).toBe(false);
    expect(await at(2000, 'same start')).toBe(false);
    expect(await readLastKnownSummary(redisClient, { orgId, months: 6 })).toEqual({
      startedAt: 2000,
      summary: { v: 'newer' },
    });
  });
});
