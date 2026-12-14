// Purpose: Client-side copy of the role/permission matrix, used only to hide UI the server would reject.
// @ts-check

/** @typedef {import('../types/api.js').PermissionsMap} PermissionsMap */
/** @typedef {import('../types/api.js').UserRole} UserRole */

/** @type {readonly UserRole[]} */
export const ROLES = [
  'owner',
  'supply_chain_manager',
  'procurement_manager',
  'inventory_manager',
  'warehouse_manager',
  'analyst',
];

/** @type {Record<UserRole | string, string>} */
export const ROLE_LABELS = {
  owner: 'Owner',
  supply_chain_manager: 'Supply Chain Manager',
  procurement_manager: 'Procurement Manager',
  inventory_manager: 'Inventory Manager',
  warehouse_manager: 'Warehouse Manager',
  analyst: 'Analyst',
};

/**
 * @param {PermissionsMap | null | undefined} permissions
 * @param {string} resource
 * @param {string} action
 * @returns {boolean}
 */
export function hasPermission(permissions, resource, action) {
  const allowed = permissions?.[resource];
  if (!allowed) return false;
  return allowed.includes(action);
}
