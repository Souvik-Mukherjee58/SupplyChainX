// Purpose: Zod request schemas for dashboard; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';

export const dashboardSummaryQuerySchema = z
  .object({
    months: z.coerce.number().int().min(1).max(24).default(12),
  })
  .strict();
