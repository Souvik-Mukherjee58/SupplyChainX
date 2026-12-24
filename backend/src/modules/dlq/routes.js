// Purpose: Express routes for dlq: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { dlqIdParamSchema, listDlqQuerySchema } from './schema.js';
import { createDlqController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').RouterDeps} RouterDeps */

/**
 * @param {AppConfig} config
 * @param {RouterDeps & { redisPublisher?: import('../../types/common.js').RedisClientLike | null }} [deps]
 */
export function createDlqRouter(config, { fetchImpl, redisPublisher = null } = {}) {
  const router = Router();
  const controller = createDlqController(config, { fetchImpl, redisPublisher });
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('dlq', 'read'),
    validate({ query: listDlqQuerySchema }),
    asyncHandler(controller.list)
  );
  router.get(
    '/:id',
    requirePermission('dlq', 'read'),
    validate({ params: dlqIdParamSchema }),
    asyncHandler(controller.getById)
  );
  router.post(
    '/:id/replay',
    requirePermission('dlq', 'replay'),
    validate({ params: dlqIdParamSchema }),
    asyncHandler(controller.replay)
  );

  return router;
}
