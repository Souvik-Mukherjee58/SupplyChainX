import { z } from 'zod';
import { objectIdSchema, paginationQuerySchema } from '../../utils/pagination.js';

export const ROLES = [
  'owner',
  'supply_chain_manager',
  'procurement_manager',
  'inventory_manager',
  'warehouse_manager',
  'analyst',
];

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
    shipments: ['read', 'create', 'update'],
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

export function hasPermission(role, resource, action) {
  const rolePerms = PERMISSIONS[role];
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

export const userIdParamSchema = z.object({
  id: objectIdSchema,
});

export const listUsersQuerySchema = paginationQuerySchema;
