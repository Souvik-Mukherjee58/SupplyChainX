// Purpose: J5 / audit-1 F4. A low-stock event can be retried for half an hour or replayed from the DLQ days later; the reorder must be sized from the stock on hand now, not the balance the event carried when it was emitted.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';
import { InventoryBalance } from '../../../src/modules/inventory/model.js';
import { Product } from '../../../src/modules/products/model.js';
import { Requisition } from '../../../src/modules/procurement/model.js';
import { withTransaction } from '../../../src/utils/transactions.js';
import { processLowStockReorder } from '../../../src/workflows/reorderWorkflow.js';

/** @param {number} eventBalance @param {number} currentQty */
async function reorderAfterStockChanged(eventBalance, currentQty) {
  const orgId = new mongoose.Types.ObjectId();
  const warehouseId = new mongoose.Types.ObjectId();
  const product = await Product.create({
    orgId,
    sku: `SKU-F4-${currentQty}`,
    name: 'Part',
    category: 'parts',
    unitCostPaise: 100,
    reorderPoint: 10,
    safetyStock: 5,
  });
  await InventoryBalance.create({
    orgId,
    productId: product._id,
    warehouseId,
    quantity: currentQty,
    totalValuePaise: currentQty * 100,
    avgCostPaise: 100,
  });
  const outcome = await withTransaction((session) =>
    processLowStockReorder({
      payload: /** @type {any} */ ({
        orgId: String(orgId),
        productId: String(product._id),
        warehouseId: String(warehouseId),
        balanceAfter: eventBalance,
      }),
      eventKey: `f4-${currentQty}-${Date.now()}`,
      prepared: null,
      config: loadConfig(process.env),
      session,
    })
  );
  const draft = await Requisition.findOne({ orgId, source: 'auto_reorder' }).lean();
  return { outcome, draft };
}

describe('reorder sized from the current balance (F4)', () => {
  it('skips when a receipt since the event already lifted stock above the reorder level', async () => {
    const { outcome, draft } = await reorderAfterStockChanged(2, 500);
    expect(outcome).toMatchObject({ skipped: true, reason: 'covered_by_stock_on_hand' });
    expect(draft).toBeNull();
  });

  it('records the stock on hand now as the plan input', async () => {
    const { draft } = await reorderAfterStockChanged(0, 4);
    expect(draft?.reorderPlan?.onHand).toBe(4);
  });
});
