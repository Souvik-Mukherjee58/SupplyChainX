import { sendSuccess } from '../../utils/envelope.js';
import { dashboardService } from './service.js';

export const dashboardController = {
  async summary(req, res) {
    const data = await dashboardService.getSummary({
      orgId: req.user.orgId,
      months: req.validated.query.months,
      redisClient: req.app?.locals?.redisClient || null,
    });
    return sendSuccess(res, data);
  },
};
