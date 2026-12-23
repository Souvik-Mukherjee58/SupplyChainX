// Purpose: The role-granting rule as a full table: owners grant anything, everyone else only roles strictly below their own.
import { canGrantRole, ROLES } from '@supplychainx/shared/domain';
import { describe, expect, it } from 'vitest';

const ABOVE_ANALYST = ['procurement_manager', 'inventory_manager', 'warehouse_manager'];
/** @type {Record<string, string[]>} */
const GRANTABLE = {
  owner: [...ROLES],
  supply_chain_manager: [...ABOVE_ANALYST, 'analyst'],
  procurement_manager: ['analyst'],
  inventory_manager: ['analyst'],
  warehouse_manager: ['analyst'],
  analyst: [],
};

describe('canGrantRole', () => {
  it.each(ROLES.map((r) => [r]))('%s grants exactly the expected roles', (actor) => {
    const granted = ROLES.filter((target) => canGrantRole(actor, target));
    expect(granted).toEqual(ROLES.filter((r) => GRANTABLE[actor]?.includes(r)));
  });

  it('nobody but an owner can create an owner or a peer of themselves', () => {
    for (const actor of ROLES.filter((r) => r !== 'owner')) {
      expect(canGrantRole(actor, 'owner')).toBe(false);
      expect(canGrantRole(actor, actor)).toBe(false);
    }
  });
});
