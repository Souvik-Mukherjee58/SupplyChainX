// Purpose: Zod request schemas for anomalies; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { ANOMALY_SEVERITIES, ANOMALY_STATUSES, ML_MODEL_NAMES } from '@supplychainx/shared/domain';

export const anomalyIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listAnomaliesQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(ANOMALY_STATUSES).optional(),
    severity: z.enum(ANOMALY_SEVERITIES).optional(),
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
    modelName: z.enum(ML_MODEL_NAMES).optional(),
  })
  .strict();
