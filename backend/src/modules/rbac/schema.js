// Purpose: Zod request schemas for rbac; the single source of input validation at the HTTP boundary.
// @ts-check
import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';
import { ROLES } from '@supplychainx/shared/domain';

/** @typedef {import('../../types/common.js').UserRole} UserRole */

export { ROLES };

/** @type {Record<UserRole, Record<string, readonly string[]>>} */
export const PERMISSIONS = {
  owner: {
    org: ['read', 'update'],
    users: ['read', 'invite', 'update_role'],
    audit: ['read'],
    warehouses: ['read', 'create', 'update', 'delete'],
    suppliers: ['read', 'create', 'update', 'delete'],
    products: ['read', 'create', 'update', 'delete'],
    inventory: ['read', 'move'],
    requisitions: ['read', 'create', 'approve', 'reject'],
    purchase_orders: ['read', 'create', 'receive', 'close'],
    dashboard: ['read'],
    forecasts: ['read'],
    notifications: ['read', 'update'],
    // G16 (J6): deleting shipment history is an owner action.
    shipments: ['read', 'create', 'update', 'delete'],
    analytics: ['read'],
    anomalies: ['read', 'acknowledge'],
    dlq: ['read', 'replay'],
  },
  supply_chain_manager: {
    org: ['read'],
    users: ['read', 'invite'],
    audit: ['read'],
    warehouses: ['read', 'create', 'update'],
    suppliers: ['read', 'create', 'update'],
    products: ['read', 'create', 'update'],
    inventory: ['read', 'move'],
    requisitions: ['read', 'create', 'approve', 'reject'],
    purchase_orders: ['read', 'create', 'receive', 'close'],
    dashboard: ['read'],
    forecasts: ['read'],
    notifications: ['read', 'update'],
    shipments: ['read', 'create', 'update'],
    analytics: ['read'],
    anomalies: ['read', 'acknowledge'],
    dlq: ['read', 'replay'],
  },
  procurement_manager: {
    warehouses: ['read'],
    suppliers: ['read', 'create', 'update'],
    products: ['read'],
    inventory: ['read'],
    requisitions: ['read', 'create', 'approve', 'reject'],
    purchase_orders: ['read', 'create', 'close'],
    dashboard: ['read'],
    forecasts: ['read'],
    notifications: ['read', 'update'],
    shipments: ['read', 'create', 'update'],
    analytics: ['read'],
    anomalies: ['read'],
  },
  inventory_manager: {
    warehouses: ['read'],
    suppliers: ['read'],
    products: ['read', 'create', 'update'],
    inventory: ['read', 'move'],
    requisitions: ['read', 'create'],
    purchase_orders: ['read'],
    dashboard: ['read'],
    forecasts: ['read'],
    notifications: ['read', 'update'],
    shipments: ['read'],
    analytics: ['read'],
    anomalies: ['read', 'acknowledge'],
  },
  warehouse_manager: {
    warehouses: ['read', 'create', 'update'],
    suppliers: ['read'],
    products: ['read'],
    inventory: ['read', 'move'],
    requisitions: ['read', 'create'],
    purchase_orders: ['read', 'receive'],
    dashboard: ['read'],
    forecasts: ['read'],
    notifications: ['read', 'update'],
    shipments: ['read', 'create', 'update'],
    analytics: ['read'],
    anomalies: ['read'],
  },
  analyst: {
    audit: ['read'],
    warehouses: ['read'],
    suppliers: ['read'],
    products: ['read'],
    inventory: ['read'],
    requisitions: ['read'],
    purchase_orders: ['read'],
    dashboard: ['read'],
    forecasts: ['read'],
    notifications: ['read', 'update'],
    shipments: ['read'],
    analytics: ['read'],
    anomalies: ['read'],
  },
};

/**
 * @param {string} role
 * @returns {UserRole | null}
 */
export function toUserRole(role) {
  return ROLES.find((r) => r === role) ?? null;
}

/**
 * @param {UserRole | string} role
 * @param {string} resource
 * @param {string} action
 * @returns {boolean}
 */
export function hasPermission(role, resource, action) {
  const validRole = toUserRole(role);
  if (!validRole) return false;
  const rolePerms = PERMISSIONS[validRole];
  if (!rolePerms) return false;
  const actions = rolePerms[resource];
  if (!actions) return false;
  return actions.includes(action);
}

export const inviteUserSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  role: z.enum(ROLES),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(ROLES),
});

export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

export const userIdParamSchema = z.object({
  id: objectIdSchema,
});

export const listUsersQuerySchema = paginationQuerySchema;
