// Purpose: HTTP adapter for audit: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/envelope.js';
import { listAuditQuerySchema } from './schema.js';
import { auditService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const auditController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async list(req, res) {
    const { page, limit, resource, action } = getValidated(req, 'query', listAuditQuerySchema);
    const result = await auditService.list({
      orgId: req.user?.orgId ?? '',
      page,
      limit,
      resource,
      action,
    });
    return sendSuccess(res, result.items, result.meta);
  },
};
