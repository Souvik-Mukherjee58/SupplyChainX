// @ts-check
import { Readable } from 'node:stream';
import { sendSuccess } from '../../utils/envelope.js';
import { analyticsService } from './service.js';

export const analyticsController = {
  async overview(req, res) {
    const data = await analyticsService.getOverview({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    return sendSuccess(res, data);
  },

  async exportCsv(req, res) {
    const csv = await analyticsService.exportCsv({
      orgId: req.user.orgId,
      ...req.validated.query,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="supplychainx-analytics.csv"');
    res.status(200);
    const lines = csv
      .split('\n')
      .filter(Boolean)
      .map((line) => `${line}\n`);
    return Readable.from(lines).pipe(res);
  },
};
