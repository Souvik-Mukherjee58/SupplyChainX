// Purpose: Audit A8. The dashboard summary computes inventory value, units and the low-stock count in the database, without loading every balance and product of the org into the API process, and gets the same numbers.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dashboardRepository } from '../../../src/modules/dashboard/repository.js';
import { InventoryBalance } from '../../../src/modules/inventory/model.js';
import { Product } from '../../../src/modules/products/model.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dashboard inventory metrics (A8)', () => {
  it('are aggregated in the database, with the same totals', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const other = new mongoose.Types.ObjectId();
    const wh = new mongoose.Types.ObjectId();
    const mk = (/** @type {any} */ o, /** @type {string} */ sku, /** @type {number} */ rop) =>
      Product.create({
        orgId: o,
        sku,
        name: sku,
        category: 'parts',
        unitCostPaise: 100,
        reorderPoint: rop,
      });
    const [low, ok, edge] = await Promise.all([
      mk(orgId, 'LOW', 10),
      mk(orgId, 'OK', 5),
      mk(orgId, 'EDGE', 7),
    ]);
    const otherProduct = await mk(other, 'X', 100);
    await InventoryBalance.insertMany([
      {
        orgId,
        productId: low._id,
        warehouseId: wh,
        quantity: 3,
        totalValuePaise: 300,
        avgCostPaise: 100,
      },
      {
        orgId,
        productId: ok._id,
        warehouseId: wh,
        quantity: 50,
        totalValuePaise: 5000,
        avgCostPaise: 100,
      },
      {
        orgId,
        productId: edge._id,
        warehouseId: wh,
        quantity: 7,
        totalValuePaise: 700,
        avgCostPaise: 100,
      },
      // Another org's balance never counts.
      {
        orgId: other,
        productId: otherProduct._id,
        warehouseId: wh,
        quantity: 1,
        totalValuePaise: 999,
        avgCostPaise: 999,
      },
    ]);
    const balanceFind = vi.spyOn(InventoryBalance, 'find');
    const productFind = vi.spyOn(Product, 'find');

    const summary = await dashboardRepository.aggregateSummary({ orgId, months: 6 });

    expect(summary).toMatchObject({ inventoryValuePaise: 6000, totalUnits: 60, lowStockCount: 2 });
    expect(balanceFind).not.toHaveBeenCalled();
    expect(productFind).not.toHaveBeenCalled();
  });
});
