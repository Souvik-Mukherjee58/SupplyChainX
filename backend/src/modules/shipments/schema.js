// Purpose: Zod request schemas for shipments; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { CARRIER_CODES } from './carrierAdapter.js';

export const shipmentIdParamSchema = z
  .object({
    id: objectIdSchema,
  })
  .strict();

export const createShipmentSchema = z
  .object({
    purchaseOrderId: objectIdSchema,
    carrierCode: z.enum(CARRIER_CODES).default('SIM-EXPRESS'),
    origin: z.string().trim().min(2).max(120).optional(),
    distanceKm: z.coerce.number().int().min(1).max(20000).default(450),
    simulatedDelayHours: z.coerce.number().int().min(0).max(720).default(0),
  })
  .strict();

export const updateShipmentSchema = z
  .object({
    origin: z.string().trim().min(2).max(120).optional(),
    destination: z.string().trim().min(2).max(120).optional(),
    distanceKm: z.coerce.number().int().min(1).max(20000).optional(),
    expectedDeliveryDate: z.coerce.date().optional(),
    version: z.coerce.number().int().min(1).optional(),
  })
  .strict();

export const trackShipmentSchema = z
  .object({
    action: z.enum(['advance', 'delay', 'deliver']).default('advance'),
    delayHours: z.coerce.number().int().min(1).max(720).default(48),
    location: z.string().trim().min(2).max(120).optional(),
    message: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export const predictDelayBodySchema = z
  .object({
    weatherRiskScore: z.coerce.number().min(0).max(1).default(0.25),
    isPeakSeason: z.coerce.number().int().min(0).max(1).optional(),
  })
  .strict();

export const listShipmentsQuerySchema = paginationQuerySchema
  .extend({
    status: z
      .enum([
        'LABEL_CREATED',
        'IN_TRANSIT',
        'DELAYED',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'CANCELLED',
      ])
      .optional(),
    delayed: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true')),
    purchaseOrderId: objectIdSchema.optional(),
    supplierId: objectIdSchema.optional(),
  })
  .strict();
