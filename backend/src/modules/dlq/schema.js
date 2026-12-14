// Purpose: Zod request schemas for dlq; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

export const dlqIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listDlqQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(['PENDING', 'REPLAYED']).optional(),
    queueName: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
