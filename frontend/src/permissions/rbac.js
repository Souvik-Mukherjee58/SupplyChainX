export const ROLES = [
  'owner',
  'supply_chain_manager',
  'procurement_manager',
  'inventory_manager',
  'warehouse_manager',
  'analyst',
];

export const ROLE_LABELS = {
  owner: 'Owner',
  supply_chain_manager: 'Supply Chain Manager',
  procurement_manager: 'Procurement Manager',
  inventory_manager: 'Inventory Manager',
  warehouse_manager: 'Warehouse Manager',
  analyst: 'Analyst',
};

export function hasPermission(permissions, resource, action) {
  if (!permissions || !permissions[resource]) return false;
  return permissions[resource].includes(action);
}
