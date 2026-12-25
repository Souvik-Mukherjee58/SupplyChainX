// Purpose: Zod request schemas for procurement; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { PO_STATUSES, REQUISITION_STATUSES } from '@supplychainx/shared/domain';
import {
  MAX_REVIEW_PERIOD_DAYS,
  SERVICE_LEVEL_MAX,
  SERVICE_LEVEL_MIN,
} from '../../domain/reorderPolicy.js';

export { REQUISITION_STATUSES };

/** @type {Record<string, readonly string[]>} */
export const REQUISITION_TRANSITIONS = {
  // G2 (J6): a draft or an approved requisition that will never go ahead can be cancelled.
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['APPROVED', 'REJECTED'],
  APPROVED: ['CONVERTED_TO_PO', 'CANCELLED'],
  REJECTED: [],
  CONVERTED_TO_PO: [],
  CANCELLED: [],
};

export { PO_STATUSES };

/** @type {Record<string, readonly string[]>} */
export const PO_TRANSITIONS = {
  // G2 (J6): an order with no receipts can be cancelled; one with receipts is closed instead.
  OPEN: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'],
  RECEIVED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};

/**
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function canTransitionRequisition(fromStatus, toStatus) {
  return REQUISITION_TRANSITIONS[fromStatus]?.includes(toStatus) ?? false;
}

/**
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function canTransitionPo(fromStatus, toStatus) {
  return PO_TRANSITIONS[fromStatus]?.includes(toStatus) ?? false;
}

export const procurementIdParamSchema = z.object({
  id: objectIdSchema,
});

export const listRequisitionsQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(REQUISITION_STATUSES).optional(),
  })
  .strict();

export const listPurchaseOrdersQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(PO_STATUSES).optional(),
  })
  .strict();

export const createRequisitionSchema = z.object({
  warehouseId: objectIdSchema,
  supplierId: objectIdSchema.nullable().optional().default(null),
  notes: z.string().trim().max(400).optional().default(''),
  submit: z.boolean().optional().default(false),
  items: z
    .array(
      z.object({
        productId: objectIdSchema,
        quantity: z.number().int().positive(),
        unitCostPaise: z.number().int().min(0).optional(),
      })
    )
    .min(1),
});

export const versionedActionSchema = z.object({
  version: z.number().int().min(1),
});

export const rejectRequisitionSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().max(300).optional().default(''),
});

export const convertToPoSchema = z.object({
  version: z.number().int().min(1),
  supplierId: objectIdSchema,
  expectedDeliveryDate: z.coerce.date(),
});

export const receiveGoodsSchema = z.object({
  version: z.number().int().min(1),
  receivedAt: z.coerce.date().optional(),
  notes: z.string().trim().max(400).optional().default(''),
  items: z
    .array(
      z
        .object({
          // The PO line to receive against. Required when the PO has the product on several lines.
          lineId: objectIdSchema.optional(),
          productId: objectIdSchema.optional(),
          quantityReceived: z.number().int().positive(),
        })
        .refine((item) => item.lineId || item.productId, {
          message: 'Each receipt item needs a lineId or a productId',
        })
    )
    .min(1),
});

// H1: the org's reorder settings; at least one field.
export const updateReorderSettingsSchema = z
  .object({
    serviceLevel: z.number().min(SERVICE_LEVEL_MIN).max(SERVICE_LEVEL_MAX).optional(),
    reviewPeriodDays: z.number().int().min(1).max(MAX_REVIEW_PERIOD_DAYS).optional(),
  })
  .strict()
  .refine((v) => v.serviceLevel !== undefined || v.reviewPeriodDays !== undefined, {
    message: 'Provide serviceLevel, reviewPeriodDays or both',
  });
