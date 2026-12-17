// Purpose: Zod request schemas for notifications; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { NOTIFICATION_TYPES, BOOLEAN_STRINGS } from '@supplychainx/shared/domain';

export const notificationIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const listNotificationsQuerySchema = paginationQuerySchema
  .extend({
    unreadOnly: z
      .enum(BOOLEAN_STRINGS)
      .optional()
      .transform((v) => v === 'true'),
    type: z.enum(NOTIFICATION_TYPES).optional(),
    since: z.coerce.date().optional(),
  })
  .strict();
