// Purpose: HTTP adapter for warehouses: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import {
  createWarehouseSchema,
  listWarehousesQuerySchema,
  updateWarehouseSchema,
} from './schema.js';
import { warehouseService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const warehouseController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async list(req, res) {
    const query = getValidated(req, 'query', listWarehousesQuerySchema);
    const result = await warehouseService.list({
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
    const item = await warehouseService.getById({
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
    const body = getValidated(req, 'body', createWarehouseSchema);
    const created = await warehouseService.create({
      orgId: req.user?.orgId ?? '',
      actorUserId: req.user?.userId ?? '',
      actorRole: req.user?.role ?? 'analyst',
      data: body,
      requestId: getRequestId(req),
    });
    return sendSuccess(res, created, {}, 201);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async update(req, res) {
    const body = getValidated(req, 'body', updateWarehouseSchema);
    const updated = await warehouseService.update({
      orgId: req.user?.orgId ?? '',
      actorUserId: req.user?.userId ?? '',
      actorRole: req.user?.role ?? 'analyst',
      id: String(req.params['id'] ?? ''),
      data: body,
      requestId: getRequestId(req),
    });
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async remove(req, res) {
    const result = await warehouseService.remove({
      orgId: req.user?.orgId ?? '',
      actorUserId: req.user?.userId ?? '',
      actorRole: req.user?.role ?? 'analyst',
      id: String(req.params['id'] ?? ''),
      requestId: getRequestId(req),
    });
    return sendSuccess(res, result);
  },
};
