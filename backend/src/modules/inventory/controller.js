// Purpose: HTTP adapter for inventory: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getActorContext, sendSuccess } from '../../utils/envelope.js';
import { transactionalCompletion } from '../../middleware/idempotencyKey.js';
import { invalidateDashboardCache } from '../dashboard/cache.js';
import {
  createMovementSchema,
  listBalancesQuerySchema,
  listMovementsQuerySchema,
} from './schema.js';
import { inventoryService } from './service.js';

/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

export const inventoryController = {
  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async listBalances(req, res) {
    const query = getValidated(req, 'query', listBalancesQuerySchema);
    const result = await inventoryService.listBalances({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async listMovements(req, res) {
    const query = getValidated(req, 'query', listMovementsQuerySchema);
    const result = await inventoryService.listMovements({
      orgId: req.user?.orgId ?? '',
      ...query,
    });
    return sendSuccess(res, result.items, result.meta);
  },

  /**
   * @param {AuthenticatedRequest} req
   * @param {ExpressResponse} res
   */
  async createMovement(req, res) {
    const body = getValidated(req, 'body', createMovementSchema);
    const actor = getActorContext(req);
    const result = await inventoryService.recordMovement({
      ...actor,
      data: body,
      completeIdempotency: transactionalCompletion(res, 201),
    });
    const onOutboxEvents = req.app?.locals?.onOutboxEvents;
    if (typeof onOutboxEvents === 'function' && result.outboxEvents.length > 0) {
      await onOutboxEvents(result.outboxEvents);
    }
    await invalidateDashboardCache(req.app?.locals?.redisClient, actor.orgId);
    return sendSuccess(res, result, {}, 201);
  },
};
