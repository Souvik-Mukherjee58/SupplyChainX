// Purpose: Zod request schemas for procurement; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

/** @type {readonly ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CONVERTED_TO_PO']} */
export const REQUISITION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'CONVERTED_TO_PO',
];

/** @type {Record<string, readonly string[]>} */
export const REQUISITION_TRANSITIONS = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['APPROVED', 'REJECTED'],
  APPROVED: ['CONVERTED_TO_PO'],
  REJECTED: [],
  CONVERTED_TO_PO: [],
};

/** @type {readonly ['OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED']} */
export const PO_STATUSES = ['OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];

/** @type {Record<string, readonly string[]>} */
export const PO_TRANSITIONS = {
  OPEN: ['PARTIALLY_RECEIVED', 'RECEIVED'],
  PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'],
  RECEIVED: ['CLOSED'],
  CLOSED: [],
};

/**
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function canTransitionRequisition(fromStatus, toStatus) {
  return (REQUISITION_TRANSITIONS[fromStatus] || []).includes(toStatus);
}

/**
 * @param {string} fromStatus
 * @param {string} toStatus
 * @returns {boolean}
 */
export function canTransitionPo(fromStatus, toStatus) {
  return (PO_TRANSITIONS[fromStatus] || []).includes(toStatus);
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
      z.object({
        productId: objectIdSchema,
        quantityReceived: z.number().int().positive(),
      })
    )
    .min(1),
});
