// @ts-check
import { dashboardRepository } from './repository.js';

export const dashboardService = {
  async getSummary({ orgId, months }) {
    return dashboardRepository.aggregateSummary({ orgId, months });
  },
};
