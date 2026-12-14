// Purpose: Zod request schemas for notifications; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

export const notificationIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listNotificationsQuerySchema = paginationQuerySchema
  .extend({
    unreadOnly: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
    type: z.enum(['low_stock_reorder', 'shipment_delayed', 'anomaly_alert', 'system']).optional(),
    since: z.coerce.date().optional(),
  })
  .strict();
