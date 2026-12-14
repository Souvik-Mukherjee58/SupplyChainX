// Purpose: Zod request schemas for suppliers; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

export const supplierIdParamSchema = z.object({
  id: objectIdSchema,
});

export const supplierDocumentParamSchema = z.object({
  id: objectIdSchema,
  docId: objectIdSchema,
});

export const listSuppliersQuerySchema = paginationQuerySchema
  .extend({
    category: z.string().trim().optional(),
  })
  .strict();

const supplierDocumentInputSchema = z.object({
  name: z.string().trim().min(1).max(150),
  docType: z.string().trim().min(1).max(60),
  mimeType: z.string().trim().max(120).optional().default('application/pdf'),
  sizeBytes: z.number().int().min(0).optional().default(0),
  storageKey: z.string().trim().max(300).optional().default(''),
});

export const createSupplierSchema = z.object({
  code: z.string().trim().min(2).max(32).toUpperCase(),
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(60),
  contact: z.object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().email().toLowerCase(),
    phone: z.string().trim().max(40).optional().default(''),
  }),
  leadTimeDays: z.number().int().min(1).max(365).default(7),
  documents: z.array(supplierDocumentInputSchema).optional().default([]),
  isActive: z.boolean().optional().default(true),
});

export const updateSupplierSchema = createSupplierSchema.partial();
