// Purpose: Zod request schemas for warehouses; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { updateSchemaFrom } from '../../utils/updateSchema.js';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

export const warehouseIdParamSchema = z.object({
  id: objectIdSchema,
});

export const listWarehousesQuerySchema = paginationQuerySchema;

export const createWarehouseSchema = z.object({
  code: z.string().trim().min(2).max(32).toUpperCase(),
  name: z.string().trim().min(2).max(120),
  location: z.object({
    city: z.string().trim().min(1).max(80),
    state: z.string().trim().max(80).optional().default(''),
    country: z.string().trim().min(2).max(60).default('IN'),
    address: z.string().trim().max(240).optional().default(''),
  }),
  capacityUnits: z.number().int().min(0),
  isActive: z.boolean().optional().default(true),
});

export const updateWarehouseSchema = updateSchemaFrom(createWarehouseSchema);
