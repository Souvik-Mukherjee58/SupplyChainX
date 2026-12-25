// Purpose: HTTP adapter for procurement: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { transactionalCompletion } from '../../middleware/idempotencyKey.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import {
  convertToPoSchema,
  createRequisitionSchema,
  listPurchaseOrdersQuerySchema,
  listRequisitionsQuerySchema,
  receiveGoodsSchema,
  rejectRequisitionSchema,
  updateReorderSettingsSchema,
  versionedActionSchema,
} from './schema.js';
import { procurementService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

/**
 * G2: cancel a purchase order or requisition, then drop the dashboard cache.
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 * @param {(params: import('./cancelService.js').CancelParams) => Promise<unknown>} cancel
 */
async function cancelDocument(req, res, cancel) {
  const body = getValidated(req, 'body', versionedActionSchema);
  const actor = getActorContext(req);
  const updated = await cancel({
    ...actor,
    id: String(req.params['id'] ?? ''),
    version: body.version,
  });
  await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
  return sendSuccess(res, updated);
}

export const procurementController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async listRequisitions(req, res) {
    const query = getValidated(req, 'query', listRequisitionsQuerySchema);
    const result = await procurementService.listRequisitions({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async getRequisition(req, res) {
    const doc = await procurementService.getRequisition({
      orgId: req.user?.orgId ?? '',
      id: String(req.params['id'] ?? ''),
    });
    return sendSuccess(res, doc);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async createRequisition(req, res) {
    const body = getValidated(req, 'body', createRequisitionSchema);
    const created = await procurementService.createRequisition({
      ...getActorContext(req),
      data: body,
      completeIdempotency: transactionalCompletion(res, 201),
    });
    return sendSuccess(res, created, {}, 201);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async submitRequisition(req, res) {
    const body = getValidated(req, 'body', versionedActionSchema);
    const updated = await procurementService.submitRequisition({
      ...getActorContext(req),
      id: String(req.params['id'] ?? ''),
      version: body.version,
    });
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async approveRequisition(req, res) {
    const body = getValidated(req, 'body', versionedActionSchema);
    const updated = await procurementService.approveRequisition({
      ...getActorContext(req),
      id: String(req.params['id'] ?? ''),
      version: body.version,
    });
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async rejectRequisition(req, res) {
    const body = getValidated(req, 'body', rejectRequisitionSchema);
    const updated = await procurementService.rejectRequisition({
      ...getActorContext(req),
      id: String(req.params['id'] ?? ''),
      version: body.version,
      reason: body.reason,
    });
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async convertToPo(req, res) {
    const body = getValidated(req, 'body', convertToPoSchema);
    const actor = getActorContext(req);
    const po = await procurementService.convertToPo({
      ...actor,
      id: String(req.params['id'] ?? ''),
      version: body.version,
      supplierId: body.supplierId,
      expectedDeliveryDate: body.expectedDeliveryDate,
      completeIdempotency: transactionalCompletion(res, 201),
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
    return sendSuccess(res, po, {}, 201);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async listPurchaseOrders(req, res) {
    const query = getValidated(req, 'query', listPurchaseOrdersQuerySchema);
    const result = await procurementService.listPurchaseOrders({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async getPurchaseOrder(req, res) {
    const po = await procurementService.getPurchaseOrder({
      orgId: req.user?.orgId ?? '',
      id: String(req.params['id'] ?? ''),
    });
    return sendSuccess(res, po);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async receiveGoods(req, res) {
    const body = getValidated(req, 'body', receiveGoodsSchema);
    const actor = getActorContext(req);
    const result = await procurementService.receiveGoods({
      ...actor,
      id: String(req.params['id'] ?? ''),
      data: body,
      completeIdempotency: transactionalCompletion(res, 201),
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
    return sendSuccess(res, result, {}, 201);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async cancelPurchaseOrder(req, res) {
    return cancelDocument(req, res, procurementService.cancelPurchaseOrder);
  },

  /**
   * G2: cancel a draft or approved requisition.
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async cancelRequisition(req, res) {
    return cancelDocument(req, res, procurementService.cancelRequisition);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async closePurchaseOrder(req, res) {
    const body = getValidated(req, 'body', versionedActionSchema);
    const actor = getActorContext(req);
    const updated = await procurementService.closePurchaseOrder({
      ...actor,
      id: String(req.params['id'] ?? ''),
      version: body.version,
    });
    await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
    return sendSuccess(res, updated);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async getReorderSettings(req, res) {
    const settings = await procurementService.getReorderSettings({
      orgId: req.user?.orgId ?? '',
    });
    return sendSuccess(res, settings);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async updateReorderSettings(req, res) {
    const body = getValidated(req, 'body', updateReorderSettingsSchema);
    const settings = await procurementService.updateReorderSettings({
      ...getActorContext(req),
      patch: body,
    });
    return sendSuccess(res, settings);
  },
};
