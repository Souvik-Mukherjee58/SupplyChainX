// Purpose: Express routes for inventory: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { idempotencyKeyMiddleware } from '../../middleware/idempotencyKey.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  createMovementSchema,
  listBalancesQuerySchema,
  listMovementsQuerySchema,
} from './schema.js';
import { inventoryController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createInventoryRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/balances',
    requirePermission('inventory', 'read'),
    validate({ query: listBalancesQuerySchema }),
    asyncHandler(inventoryController.listBalances)
  );
  router.get(
    '/movements',
    requirePermission('inventory', 'read'),
    validate({ query: listMovementsQuerySchema }),
    asyncHandler(inventoryController.listMovements)
  );
  router.post(
    '/movements',
    requirePermission('inventory', 'move'),
    idempotencyKeyMiddleware(),
    validate({ body: createMovementSchema }),
    asyncHandler(inventoryController.createMovement)
  );

  return router;
}
