// Purpose: Zod request schemas for products; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { updateSchemaFrom } from '../../utils/updateSchema.js';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { SERVICE_LEVEL_MAX, SERVICE_LEVEL_MIN } from '../../domain/reorderPolicy.js';

export const productIdParamSchema = z.object({
  id: objectIdSchema,
});

export const listProductsQuerySchema = paginationQuerySchema
  .extend({
    category: z.string().trim().optional(),
  })
  .strict();

export const createProductSchema = z.object({
  sku: z.string().trim().min(2).max(48).toUpperCase(),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(60),
  unit: z.string().trim().min(1).max(24).default('unit'),
  unitCostPaise: z.number().int().min(0),
  reorderPoint: z.number().int().min(0).default(10),
  safetyStock: z.number().int().min(0).default(5),
  // H1: target service level for this product's reorders; null (default) uses the org's.
  serviceLevel: z.number().min(SERVICE_LEVEL_MIN).max(SERVICE_LEVEL_MAX).nullable().optional(),
  preferredSupplierId: objectIdSchema.nullable().optional().default(null),
  isActive: z.boolean().optional().default(true),
});

export const updateProductSchema = updateSchemaFrom(createProductSchema);
