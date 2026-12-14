// Purpose: Express routes for warehouses: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  createWarehouseSchema,
  listWarehousesQuerySchema,
  updateWarehouseSchema,
  warehouseIdParamSchema,
} from './schema.js';
import { warehouseController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createWarehousesRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('warehouses', 'read'),
    validate({ query: listWarehousesQuerySchema }),
    asyncHandler(warehouseController.list)
  );
  router.get(
    '/:id',
    requirePermission('warehouses', 'read'),
    validate({ params: warehouseIdParamSchema }),
    asyncHandler(warehouseController.getById)
  );
  router.post(
    '/',
    requirePermission('warehouses', 'create'),
    validate({ body: createWarehouseSchema }),
    asyncHandler(warehouseController.create)
  );
  router.patch(
    '/:id',
    requirePermission('warehouses', 'update'),
    validate({ params: warehouseIdParamSchema, body: updateWarehouseSchema }),
    asyncHandler(warehouseController.update)
  );
  router.delete(
    '/:id',
    requirePermission('warehouses', 'delete'),
    validate({ params: warehouseIdParamSchema }),
    asyncHandler(warehouseController.remove)
  );

  return router;
}
