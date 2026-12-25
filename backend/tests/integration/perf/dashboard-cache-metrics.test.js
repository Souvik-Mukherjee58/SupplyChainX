// Purpose: overnight-6 P1 (measure first). Every dashboard summary served is counted by where it came from, so the cache hit rate under load can be read from /metrics: `fresh` from the cache, `computed` by aggregating.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dashboardRepository } from '../../../src/modules/dashboard/repository.js';
import { dashboardService } from '../../../src/modules/dashboard/service.js';
import { metricsRegistry } from '../../../src/observability/metrics.js';

afterEach(() => vi.restoreAllMocks());

/** @param {string} source */
async function served(source) {
  const metric = await metricsRegistry
    .getSingleMetric('supplychainx_dashboard_summary_total')
    ?.get();
  return metric?.values.find((v) => v.labels['source'] === source)?.value ?? 0;
}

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

describe('dashboard summaries are counted by source', () => {
  it('counts a computed summary, then a cache hit', async () => {
    vi.spyOn(dashboardRepository, 'aggregateSummary').mockResolvedValue(
      /** @type {any} */ ({ totalUnits: 1 })
    );
    const redisClient = /** @type {any} */ (fakeRedis());
    const orgId = new mongoose.Types.ObjectId();
    const computed = await served('computed');
    const fresh = await served('fresh');
    await dashboardService.getSummary({ orgId, months: 6, redisClient });
    expect(await served('computed')).toBe(computed + 1);
    await dashboardService.getSummary({ orgId, months: 6, redisClient });
    expect(await served('fresh')).toBe(fresh + 1);
  });
});
