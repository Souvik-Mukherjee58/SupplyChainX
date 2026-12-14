// Purpose: Express routes for suppliers: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { supplierUploadMiddleware } from '../../utils/fileUpload.js';
import {
  createSupplierSchema,
  listSuppliersQuerySchema,
  supplierDocumentParamSchema,
  supplierIdParamSchema,
  updateSupplierSchema,
} from './schema.js';
import { createSupplierController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createSuppliersRouter(config) {
  const router = Router();
  const controller = createSupplierController(config);
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('suppliers', 'read'),
    validate({ query: listSuppliersQuerySchema }),
    asyncHandler(controller.list)
  );
  router.get(
    '/:id',
    requirePermission('suppliers', 'read'),
    validate({ params: supplierIdParamSchema }),
    asyncHandler(controller.getById)
  );
  router.post(
    '/',
    requirePermission('suppliers', 'create'),
    validate({ body: createSupplierSchema }),
    asyncHandler(controller.create)
  );
  router.patch(
    '/:id',
    requirePermission('suppliers', 'update'),
    validate({ params: supplierIdParamSchema, body: updateSupplierSchema }),
    asyncHandler(controller.update)
  );
  router.delete(
    '/:id',
    requirePermission('suppliers', 'delete'),
    validate({ params: supplierIdParamSchema }),
    asyncHandler(controller.remove)
  );
  router.post(
    '/:id/documents',
    requirePermission('suppliers', 'update'),
    validate({ params: supplierIdParamSchema }),
    supplierUploadMiddleware.single('file'),
    asyncHandler(controller.uploadDocument)
  );
  router.get(
    '/:id/documents/:docId',
    requirePermission('suppliers', 'read'),
    validate({ params: supplierDocumentParamSchema }),
    asyncHandler(controller.downloadDocument)
  );

  return router;
}
