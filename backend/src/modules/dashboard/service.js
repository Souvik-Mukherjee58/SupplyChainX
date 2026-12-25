// Purpose: Business rules for dashboard; owns transactions and audit so controllers and repositories stay thin.
// @ts-check
import { observeDashboardSummary } from '../../observability/dashboardMetrics.js';
import { dashboardRepository } from './repository.js';
import {
  getCachedDashboardSummary,
  readDashboardGeneration,
  setCachedDashboardSummary,
} from './cache.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */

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
    // F36: remember the invalidation marker, so a summary computed across one is not cached.
    const generation = await readDashboardGeneration(redisClient, orgId);
    const summary = await dashboardRepository.aggregateSummary({ orgId, months });
    await setCachedDashboardSummary(redisClient, { orgId, months, generation }, summary);
    observeDashboardSummary('computed');
    return summary;
  },
};
