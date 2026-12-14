// Purpose: Zod request schemas for forecast; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema } from '../../utils/pagination.js';

export const demandForecastSchema = z.object({
  productId: objectIdSchema,
  warehouseId: objectIdSchema.optional(),
  horizonDays: z.number().int().min(1).max(60).default(14),
});
