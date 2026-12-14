// Purpose: HTTP adapter for products: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from './schema.js';
import { productService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const productController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async list(req, res) {
    const query = getValidated(req, 'query', listProductsQuerySchema);
    const result = await productService.list({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async getById(req, res) {
    const item = await productService.getById({
      orgId: req.user?.orgId ?? '',
      id: String(req.params['id'] ?? ''),
    });
    return sendSuccess(res, item);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async create(req, res) {
    const body = getValidated(req, 'body', createProductSchema);
    const created = await productService.create({
      ...getActorContext(req),
      data: body,
    });
    return sendSuccess(res, created, {}, 201);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async update(req, res) {
    const body = getValidated(req, 'body', updateProductSchema);
    const actor = getActorContext(req);
    const updated = await productService.update({
      ...actor,
      id: String(req.params['id'] ?? ''),
      data: body,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async remove(req, res) {
    const actor = getActorContext(req);
    const result = await productService.remove({
      ...actor,
      id: String(req.params['id'] ?? ''),
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
    return sendSuccess(res, result);
  },
};
