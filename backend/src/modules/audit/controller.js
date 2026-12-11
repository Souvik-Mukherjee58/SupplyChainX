import { auditService } from './service.js';
import { sendSuccess } from '../../utils/envelope.js';

export const auditController = {
  async list(req, res) {
    const { page, limit, resource, action } = req.validated.query;
    const result = await auditService.list({
      orgId: req.user.orgId,
      page,
      limit,
      resource,
      action,
    });
    return sendSuccess(res, result.items, result.meta);
  },
};
