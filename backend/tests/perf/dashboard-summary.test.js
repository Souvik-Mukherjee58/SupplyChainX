// Purpose: Audit A8 follow-up. The dashboard summary over an org the size of the k6 load org (2,000 products x 5 warehouses = 10,000 balances) stays well inside the smoke budget; a correlated $lookup took it to about 850 ms here and failed k6 in CI.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { dashboardRepository } from '../../src/modules/dashboard/repository.js';
import { InventoryBalance } from '../../src/modules/inventory/model.js';
import { Product } from '../../src/modules/products/model.js';

describe('dashboard summary at load-org size (A8)', () => {
  it('computes the summary for 10,000 balances in under 400 ms (median of 5)', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const products = Array.from({ length: 2000 }, (_, i) => ({
      _id: new mongoose.Types.ObjectId(),
      orgId,
      sku: `S${i}`,
      name: `Product ${i}`,
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 10,
    }));
    await Product.collection.insertMany(products);
    const warehouses = Array.from({ length: 5 }, () => new mongoose.Types.ObjectId());
    await InventoryBalance.collection.insertMany(
      products.flatMap((p, i) =>
        warehouses.map((w) => ({
          orgId,
          productId: p._id,
          warehouseId: w,
          quantity: i % 20,
          totalValuePaise: 100 * (i % 20),
          avgCostPaise: 100,
        }))
      )
    );
    await dashboardRepository.aggregateSummary({ orgId, months: 6 });
    const samples = [];
    for (let i = 0; i < 5; i += 1) {
      const t0 = performance.now();
      const summary = await dashboardRepository.aggregateSummary({ orgId, months: 6 });
      samples.push(performance.now() - t0);
      expect(summary.totalUnits).toBe(5 * 100 * 190);
    }
    samples.sort((a, b) => a - b);
    process.stdout.write(`dashboard summary median: ${samples[2]?.toFixed(1)} ms\n`);
    expect(samples[2]).toBeLessThan(400);
  });
});
