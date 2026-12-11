import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  createSupplierSchema,
  listSuppliersQuerySchema,
  supplierIdParamSchema,
  updateSupplierSchema,
} from './schema.js';
import { supplierController } from './controller.js';

export function createSuppliersRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('suppliers', 'read'),
    validate({ query: listSuppliersQuerySchema }),
    asyncHandler(supplierController.list)
  );
  router.get(
    '/:id',
    requirePermission('suppliers', 'read'),
    validate({ params: supplierIdParamSchema }),
    asyncHandler(supplierController.getById)
  );
  router.post(
    '/',
    requirePermission('suppliers', 'create'),
    validate({ body: createSupplierSchema }),
    asyncHandler(supplierController.create)
  );
  router.patch(
    '/:id',
    requirePermission('suppliers', 'update'),
    validate({ params: supplierIdParamSchema, body: updateSupplierSchema }),
    asyncHandler(supplierController.update)
  );
  router.delete(
    '/:id',
    requirePermission('suppliers', 'delete'),
    validate({ params: supplierIdParamSchema }),
    asyncHandler(supplierController.remove)
  );

  return router;
}
