// Purpose: Zod request schemas for anomalies; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

export const anomalyIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listAnomaliesQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']).optional(),
    severity: z.enum(['warning', 'critical']).optional(),
    productId: objectIdSchema.optional(),
    warehouseId: objectIdSchema.optional(),
  })
  .strict();

export const acknowledgeAnomalySchema = z
  .object({
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const listPredictionsQuerySchema = paginationQuerySchema
  .extend({
    modelName: z.enum(['demand_forecast', 'delivery_delay', 'inventory_anomaly']).optional(),
  })
  .strict();
