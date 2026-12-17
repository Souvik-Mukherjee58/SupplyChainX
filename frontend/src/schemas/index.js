// Purpose: Zod form schemas so forms validate before submit with the same rules as the API.
// @ts-check
import { z } from 'zod';
import { MOVEMENT_TYPES } from '@supplychainx/shared/domain';
import { ROLES } from '../permissions/rbac.js';

export const registerSchema = z.object({
  orgName: z.string().trim().min(2, 'Organization name must be at least 2 characters').max(120),
  name: z.string().trim().min(2, 'Your name must be at least 2 characters').max(100),
  email: z.string().trim().email('Valid email required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email required'),
  password: z.string().min(1, 'Password is required'),
});

export const acceptInviteSchema = z.object({
  token: z.string().trim().min(16, 'Valid invite token is required'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const warehouseSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().min(1, 'City is required').max(80),
  state: z.string().trim().max(80).optional().default(''),
  country: z.string().trim().min(2).max(60).default('IN'),
  address: z.string().trim().max(240).optional().default(''),
  capacityUnits: z.coerce.number().int('Must be an integer').min(0),
});

export const supplierSchema = z.object({
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(60),
  contactName: z.string().trim().min(1, 'Contact name is required').max(100),
  contactEmail: z.string().trim().email('Valid email required'),
  contactPhone: z.string().trim().max(40).optional().default(''),
  leadTimeDays: z.coerce.number().int('Must be an integer').min(1).max(365),
  docName: z.string().trim().optional().default(''),
  docType: z.string().trim().optional().default('certification'),
});

export const productSchema = z.object({
  sku: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(60),
  unit: z.string().trim().min(1).max(24).default('unit'),
  unitCostPaise: z.coerce.number().int('Must be integer paise').min(0),
  reorderPoint: z.coerce.number().int('Must be an integer').min(0),
  safetyStock: z.coerce.number().int('Must be an integer').min(0),
  preferredSupplierId: z.string().optional().default(''),
});

export const movementSchema = z.object({
  type: z.enum(MOVEMENT_TYPES),
  productId: z.string().min(1, 'Select a product'),
  warehouseId: z.string().min(1, 'Select a warehouse'),
  destinationWarehouseId: z.string().optional().default(''),
  quantity: z.coerce.number().int('Must be an integer').optional(),
  quantityDelta: z.coerce.number().int('Must be an integer').optional(),
  unitCostPaise: z.coerce.number().int('Must be integer paise').min(0).optional(),
  notes: z.string().trim().max(300).optional().default(''),
});

export const requisitionSchema = z.object({
  warehouseId: z.string().min(1, 'Select a warehouse'),
  supplierId: z.string().optional().default(''),
  productId: z.string().min(1, 'Select a product'),
  quantity: z.coerce.number().int('Must be an integer').min(1),
  unitCostPaise: z.coerce.number().int('Must be integer paise').min(0),
  notes: z.string().trim().max(400).optional().default(''),
  submit: z.boolean().default(true),
});

export const inviteUserSchema = z.object({
  email: z.string().trim().email('Valid email required'),
  role: z.enum(ROLES),
});

/** @typedef {z.infer<typeof loginSchema>} LoginValues */
/** @typedef {z.infer<typeof registerSchema>} RegisterValues */
/** @typedef {z.infer<typeof acceptInviteSchema>} AcceptInviteValues */
/** @typedef {z.input<typeof warehouseSchema>} WarehouseFormInput */
/** @typedef {z.infer<typeof warehouseSchema>} WarehouseFormValues */
/** @typedef {z.input<typeof supplierSchema>} SupplierFormInput */
/** @typedef {z.infer<typeof supplierSchema>} SupplierFormValues */
/** @typedef {z.input<typeof productSchema>} ProductFormInput */
/** @typedef {z.infer<typeof productSchema>} ProductFormValues */
/** @typedef {z.input<typeof movementSchema>} MovementFormInput */
/** @typedef {z.infer<typeof movementSchema>} MovementFormValues */
/** @typedef {z.input<typeof requisitionSchema>} RequisitionFormInput */
/** @typedef {z.infer<typeof requisitionSchema>} RequisitionFormValues */
/** @typedef {z.infer<typeof inviteUserSchema>} InviteFormValues */
