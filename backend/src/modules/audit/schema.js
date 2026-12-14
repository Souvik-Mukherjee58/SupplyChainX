// Purpose: Zod request schemas for audit; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const listAuditQuerySchema = paginationQuerySchema
  .extend({
    resource: z.string().trim().optional(),
    action: z.string().trim().optional(),
  })
  .strict();
