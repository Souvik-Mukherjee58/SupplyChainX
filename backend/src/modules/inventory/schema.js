// Purpose: Zod request schemas for inventory; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { MOVEMENT_TYPES, BOOLEAN_STRINGS } from '@supplychainx/shared/domain';

export { MOVEMENT_TYPES };

export const listBalancesQuerySchema = paginationQuerySchema
  .extend({
    warehouseId: objectIdSchema.optional(),
    productId: objectIdSchema.optional(),
    lowStockOnly: z
      .enum(BOOLEAN_STRINGS)
      .optional()
      .transform((v) => v === 'true'),
  })
  .strict();

export const listMovementsQuerySchema = paginationQuerySchema
  .extend({
    warehouseId: objectIdSchema.optional(),
    productId: objectIdSchema.optional(),
    type: z.enum(MOVEMENT_TYPES).optional(),
  })
  .strict();

const receiptMovementSchema = z.object({
  type: z.literal('receipt'),
  productId: objectIdSchema,
  warehouseId: objectIdSchema,
  quantity: z.number().int().positive(),
  unitCostPaise: z.number().int().min(0).optional(),
  referenceType: z.string().trim().max(60).optional().default('manual'),
  referenceId: z.string().trim().max(120).nullable().optional().default(null),
  notes: z.string().trim().max(300).optional().default(''),
});

const issueMovementSchema = z.object({
  type: z.literal('issue'),
  productId: objectIdSchema,
  warehouseId: objectIdSchema,
  quantity: z.number().int().positive(),
  referenceType: z.string().trim().max(60).optional().default('manual'),
  referenceId: z.string().trim().max(120).nullable().optional().default(null),
  notes: z.string().trim().max(300).optional().default(''),
});

const transferMovementSchema = z
  .object({
    type: z.literal('transfer'),
    productId: objectIdSchema,
    warehouseId: objectIdSchema,
    destinationWarehouseId: objectIdSchema,
    quantity: z.number().int().positive(),
    referenceType: z.string().trim().max(60).optional().default('manual'),
    referenceId: z.string().trim().max(120).nullable().optional().default(null),
    notes: z.string().trim().max(300).optional().default(''),
  })
  .refine((data) => data.warehouseId !== data.destinationWarehouseId, {
    message: 'Source and destination warehouses must be different',
    path: ['destinationWarehouseId'],
  });

const adjustmentMovementSchema = z.object({
  type: z.literal('adjustment'),
  productId: objectIdSchema,
  warehouseId: objectIdSchema,
  quantityDelta: z
    .number()
    .int()
    .refine((v) => v !== 0, 'quantityDelta must be non-zero'),
  unitCostPaise: z.number().int().min(0).optional(),
  referenceType: z.string().trim().max(60).optional().default('manual'),
  referenceId: z.string().trim().max(120).nullable().optional().default(null),
  notes: z.string().trim().max(300).optional().default(''),
});

export const createMovementSchema = z.discriminatedUnion('type', [
  receiptMovementSchema,
  issueMovementSchema,
  transferMovementSchema,
  adjustmentMovementSchema,
]);
