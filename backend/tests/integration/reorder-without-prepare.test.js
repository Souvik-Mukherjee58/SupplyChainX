// Purpose: B2/F4. When no forecast was prepared before the transaction (the product appeared after the prepare step read it), the reorder still drafts from the product's own issue history, with no ML call inside the transaction.
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { Product } from '../../src/modules/products/model.js';
import { Requisition } from '../../src/modules/procurement/model.js';
import { withTransaction } from '../../src/utils/transactions.js';
import { processLowStockReorder } from '../../src/workflows/reorderWorkflow.js';

describe('reorder with no prepared forecast', () => {
  it('drafts from history and never calls ML', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const product = await Product.create({
      orgId,
      sku: 'SKU-NOPREP',
      name: 'Part',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 10,
      safetyStock: 5,
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const outcome = await withTransaction((session) =>
      processLowStockReorder({
        payload: /** @type {any} */ ({
          orgId: String(orgId),
          productId: String(product._id),
          warehouseId: String(warehouseId),
          balanceAfter: 3,
        }),
        eventKey: `noprep-${Date.now()}`,
        prepared: null,
        config: loadConfig(process.env),
        session,
      })
    );
    expect(outcome).toMatchObject({ deduplicated: false });
    const draft = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
    expect(draft?.notes).toContain('historical_fallback: historical-average');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
