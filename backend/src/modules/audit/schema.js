// @ts-check
import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

export const listAuditQuerySchema = paginationQuerySchema
  .extend({
    resource: z.string().trim().optional(),
    action: z.string().trim().optional(),
  })
  .strict();
