// Purpose: Role labels and permission checks used only to hide UI the server would reject; roles come from shared/domain.js.
// @ts-check
import { ROLES } from '@supplychainx/shared/domain';

/** @typedef {import('../types/api.js').PermissionsMap} PermissionsMap */
/** @typedef {import('../types/api.js').UserRole} UserRole */

export { ROLES };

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
