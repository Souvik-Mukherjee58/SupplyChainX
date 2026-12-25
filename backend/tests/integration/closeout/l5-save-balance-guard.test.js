// Purpose: overnight-5 L5. saveBalance's guards are real: the write is conditional on the revision its lock wrote, and a negative new quantity is refused by the schema's min (update validators). The old filter on the stored quantity guarded nothing and is gone.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InventoryBalance } from '../../../src/modules/inventory/model.js';
import { balanceRepository } from '../../../src/modules/inventory/balance.repository.js';

afterEach(() => vi.restoreAllMocks());

async function lockedBalance() {
  const keys = {
    orgId: new mongoose.Types.ObjectId(),
    productId: new mongoose.Types.ObjectId(),
    warehouseId: new mongoose.Types.ObjectId(),
  };
  return balanceRepository.findOrCreateBalance(keys, null);
}

describe('saveBalance guards (L5)', () => {
  it('refuses a negative new quantity', async () => {
    const balance = /** @type {any} */ (await lockedBalance());
    balance.quantity = -1;
    await expect(balanceRepository.saveBalance(balance, null)).rejects.toThrow(/quantity/i);
  });

  it('refuses a write for another revision', async () => {
    const balance = /** @type {any} */ (await lockedBalance());
    balance.revision += 5;
    await expect(balanceRepository.saveBalance(balance, null)).rejects.toThrow(/did not match/);
  });

  it('filters on the row and its revision only (no check on the stored quantity)', async () => {
    const balance = /** @type {any} */ (await lockedBalance());
    const update = vi.spyOn(InventoryBalance, 'updateOne');
    balance.quantity = 3;
    await balanceRepository.saveBalance(balance, null);
    expect(Object.keys(/** @type {any} */ (update.mock.calls[0]?.[0])).sort()).toEqual([
      '_id',
      'orgId',
      'revision',
    ]);
  });
});
