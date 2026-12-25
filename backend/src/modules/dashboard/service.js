// Purpose: Business rules for dashboard: the summary from the fresh cache, else the last-known summary within the staleness bound while one caller recomputes it, else computed now (ADR-052).
// @ts-check
import { observeDashboardSummary } from '../../observability/dashboardMetrics.js';
import { dashboardRepository } from './repository.js';
import {
  getCachedDashboardSummary,
  readDashboardGeneration,
  setCachedDashboardSummary,
} from './cache.js';
import {
  acquireRecomputeLock,
  readLastKnownSummary,
  releaseRecomputeLock,
  storeLastKnownSummary,
} from './lastKnown.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */
/** @typedef {{ orgId: IdLike, months: number, redisClient: RedisClientLike | null }} SummaryParams */

/**
 * ADR-052: the oldest summary ever served started computing at most this long ago, so every write
 * committed earlier than that is in it.
 */
const DASHBOARD_MAX_STALENESS_MS = 5000;
/** How long the caller that recomputes waits for the new summary before serving the last known. */
const REVALIDATE_WAIT_MS = 50;

/**
 * Compute the summary and store it: in the fresh cache only if no write happened meanwhile (F36),
 * and as the last known unless a later-started one is stored. Releases the recompute lock.
 * @param {SummaryParams & { lockToken?: string | undefined }} params
 */
async function recompute({ orgId, months, redisClient, lockToken }) {
  const startedAt = Date.now();
  try {
    const generation = await readDashboardGeneration(redisClient, orgId);
    const summary = await dashboardRepository.aggregateSummary({ orgId, months });
    await setCachedDashboardSummary(redisClient, { orgId, months, generation }, summary);
    await storeLastKnownSummary(redisClient, { orgId, months, startedAt }, summary);
    return summary;
  } finally {
    if (lockToken) await releaseRecomputeLock(redisClient, { orgId, months, token: lockToken });
  }
}

/**
 * The recomputed summary if it is ready within REVALIDATE_WAIT_MS, otherwise null (it carries on
 * in the background; a failure only means the last known is served).
 * @param {Promise<Record<string, unknown>>} pending
 */
async function readyWithinBudget(pending) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const budget = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), REVALIDATE_WAIT_MS);
  });
  try {
    return await Promise.race([pending.catch(() => null), budget]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The last-known summary, if it is within the bound: refreshed by this caller if no one else is
 * recomputing it. undefined when it cannot be served (none, too old, or no lock to coordinate).
 * @param {SummaryParams} params
 */
async function serveLastKnown(params) {
  const last = await readLastKnownSummary(params.redisClient, params);
  if (!last || Date.now() - last.startedAt > DASHBOARD_MAX_STALENESS_MS) return undefined;
  const lock = await acquireRecomputeLock(params.redisClient, params);
  if (lock.state === 'unavailable') return undefined;
  if (lock.state === 'held') {
    observeDashboardSummary('stale');
    return last.summary;
  }
  const recomputed = await readyWithinBudget(recompute({ ...params, lockToken: lock.token }));
  observeDashboardSummary(recomputed ? 'computed' : 'stale');
  return recomputed ?? last.summary;
}

export const dashboardService = {
  /**
   * @param {{ orgId: IdLike, months: number, redisClient?: RedisClientLike | null | undefined }} params
   */
  async getSummary({ orgId, months, redisClient = null }) {
    const cached = await getCachedDashboardSummary(redisClient, { orgId, months });
    if (cached) {
      observeDashboardSummary('fresh');
      return cached;
    }
    const params = { orgId, months, redisClient };
    const lastKnown = await serveLastKnown(params);
    if (lastKnown) return lastKnown;
    const summary = await recompute(params);
    observeDashboardSummary('computed');
    return summary;
  },
};
