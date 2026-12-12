// @ts-check
import { dashboardRepository } from './repository.js';
import { getCachedDashboardSummary, setCachedDashboardSummary } from './cache.js';

export const dashboardService = {
  async getSummary({ orgId, months, redisClient = null }) {
    const cached = await getCachedDashboardSummary(redisClient, { orgId, months });
    if (cached) return cached;
    const summary = await dashboardRepository.aggregateSummary({ orgId, months });
    await setCachedDashboardSummary(redisClient, { orgId, months }, summary);
    return summary;
  },
};
