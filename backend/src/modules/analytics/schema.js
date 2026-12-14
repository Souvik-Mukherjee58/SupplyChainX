// Purpose: Zod request schemas for analytics; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema } from '../../utils/pagination.js';

export const analyticsFilterQuerySchema = z
  .object({
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    warehouseId: objectIdSchema.optional(),
    supplierId: objectIdSchema.optional(),
    productId: objectIdSchema.optional(),
  })
  .strict();
