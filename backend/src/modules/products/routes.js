// Purpose: Express routes for products: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  createProductSchema,
  listProductsQuerySchema,
  productIdParamSchema,
  updateProductSchema,
} from './schema.js';
import { productController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {AppConfig} config */
export function createProductsRouter(config) {
  const router = Router();
  router.use(authenticate(config));

  router.get(
    '/',
    requirePermission('products', 'read'),
    validate({ query: listProductsQuerySchema }),
    asyncHandler(productController.list)
  );
  router.get(
    '/:id',
    requirePermission('products', 'read'),
    validate({ params: productIdParamSchema }),
    asyncHandler(productController.getById)
  );
  router.post(
    '/',
    requirePermission('products', 'create'),
    validate({ body: createProductSchema }),
    asyncHandler(productController.create)
  );
  router.patch(
    '/:id',
    requirePermission('products', 'update'),
    validate({ params: productIdParamSchema, body: updateProductSchema }),
    asyncHandler(productController.update)
  );
  router.delete(
    '/:id',
    requirePermission('products', 'delete'),
    validate({ params: productIdParamSchema }),
    asyncHandler(productController.remove)
  );

  return router;
}
