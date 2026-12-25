// Purpose: Express routes for procurement: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { idempotencyKeyMiddleware } from '../../middleware/idempotencyKey.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import {
  convertToPoSchema,
  createRequisitionSchema,
  listPurchaseOrdersQuerySchema,
  listRequisitionsQuerySchema,
  procurementIdParamSchema,
  receiveGoodsSchema,
  rejectRequisitionSchema,
  updateReorderSettingsSchema,
  versionedActionSchema,
} from './schema.js';
import { procurementController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/** @param {import('express').Router} router */
function registerRequisitionRoutes(router) {
  router.get(
    '/requisitions',
    requirePermission('requisitions', 'read'),
    validate({ query: listRequisitionsQuerySchema }),
    asyncHandler(procurementController.listRequisitions)
  );
  router.get(
    '/requisitions/:id',
    requirePermission('requisitions', 'read'),
    validate({ params: procurementIdParamSchema }),
    asyncHandler(procurementController.getRequisition)
  );
  router.post(
    '/requisitions',
    requirePermission('requisitions', 'create'),
    idempotencyKeyMiddleware(),
    validate({ body: createRequisitionSchema }),
    asyncHandler(procurementController.createRequisition)
  );
  router.post(
    '/requisitions/:id/submit',
    requirePermission('requisitions', 'create'),
    validate({ params: procurementIdParamSchema, body: versionedActionSchema }),
    asyncHandler(procurementController.submitRequisition)
  );
  router.post(
    '/requisitions/:id/approve',
    requirePermission('requisitions', 'approve'),
    validate({ params: procurementIdParamSchema, body: versionedActionSchema }),
    asyncHandler(procurementController.approveRequisition)
  );
  router.post(
    '/requisitions/:id/reject',
    requirePermission('requisitions', 'reject'),
    validate({ params: procurementIdParamSchema, body: rejectRequisitionSchema }),
    asyncHandler(procurementController.rejectRequisition)
  );
  router.post(
    '/requisitions/:id/convert-to-po',
    requirePermission('purchase_orders', 'create'),
    idempotencyKeyMiddleware(),
    validate({ params: procurementIdParamSchema, body: convertToPoSchema }),
    asyncHandler(procurementController.convertToPo)
  );
  // G2: withdraw a draft or an approved requisition that will not go ahead.
  router.post(
    '/requisitions/:id/cancel',
    requirePermission('requisitions', 'reject'),
    validate({ params: procurementIdParamSchema, body: versionedActionSchema }),
    asyncHandler(procurementController.cancelRequisition)
  );
}

/** @param {import('express').Router} router */
function registerPurchaseOrderRoutes(router) {
  router.get(
    '/purchase-orders',
    requirePermission('purchase_orders', 'read'),
    validate({ query: listPurchaseOrdersQuerySchema }),
    asyncHandler(procurementController.listPurchaseOrders)
  );
  router.get(
    '/purchase-orders/:id',
    requirePermission('purchase_orders', 'read'),
    validate({ params: procurementIdParamSchema }),
    asyncHandler(procurementController.getPurchaseOrder)
  );
  router.post(
    '/purchase-orders/:id/receive',
    requirePermission('purchase_orders', 'receive'),
    idempotencyKeyMiddleware(),
    validate({ params: procurementIdParamSchema, body: receiveGoodsSchema }),
    asyncHandler(procurementController.receiveGoods)
  );
  router.post(
    '/purchase-orders/:id/close',
    requirePermission('purchase_orders', 'close'),
    validate({ params: procurementIdParamSchema, body: versionedActionSchema }),
    asyncHandler(procurementController.closePurchaseOrder)
  );
  // G2: cancel an order that has received nothing.
  router.post(
    '/purchase-orders/:id/cancel',
    requirePermission('purchase_orders', 'close'),
    validate({ params: procurementIdParamSchema, body: versionedActionSchema }),
    asyncHandler(procurementController.cancelPurchaseOrder)
  );
}

/**
 * H1: the org's target service level and review period for automatic reorders.
 * @param {import('express').Router} router
 */
function registerReorderSettingsRoutes(router) {
  // Readable by every role that sees requisitions, which these settings size (review R13);
  // changing them is an org-level decision.
  router.get(
    '/reorder-settings',
    requirePermission('requisitions', 'read'),
    asyncHandler(procurementController.getReorderSettings)
  );
  router.patch(
    '/reorder-settings',
    requirePermission('org', 'update'),
    validate({ body: updateReorderSettingsSchema }),
    asyncHandler(procurementController.updateReorderSettings)
  );
}

/** @param {AppConfig} config */
export function createProcurementRouter(config) {
  const router = Router();
  router.use(authenticate(config));
  registerRequisitionRoutes(router);
  registerPurchaseOrderRoutes(router);
  registerReorderSettingsRoutes(router);
  return router;
}
