// Purpose: J5 / audit-1 F33. When an open auto-reorder draft already covers the product and warehouse, the low-stock prepare step does not call the ML service: the transaction would deduplicate the event anyway, so the forecast would be wasted.
import mongoose from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';
import { Requisition } from '../../../src/modules/procurement/model.js';
import { Product } from '../../../src/modules/products/model.js';
import { prepareLowStockReorder } from '../../../src/workflows/reorderWorkflow.js';

describe('prepare step with an open auto-reorder draft (F33)', () => {
  it('skips the ML forecast', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const product = await Product.create({
      orgId,
      sku: 'SKU-F33',
      name: 'Part',
      category: 'parts',
      unitCostPaise: 100,
      reorderPoint: 10,
    });
    await Requisition.create({
      orgId,
      reqNumber: 'REQ-F33-1',
      warehouseId,
      requesterId: new mongoose.Types.ObjectId(),
      source: 'auto_reorder',
      status: 'DRAFT',
      items: [
        {
          productId: product._id,
          sku: 'SKU-F33',
          name: 'Part',
          quantity: 5,
          unitCostPaise: 100,
          lineTotalPaise: 500,
        },
      ],
      totalAmountPaise: 500,
    });
    const fetchImpl = vi.fn();
    const prepared = await prepareLowStockReorder({
      payload: /** @type {any} */ ({
        orgId: String(orgId),
        productId: String(product._id),
        warehouseId: String(warehouseId),
        balanceAfter: 2,
      }),
      config: loadConfig({
        ...process.env,
        ML_SERVICE_URL: 'http://ml.test',
        ML_INTERNAL_TOKEN: 'internal-token',
      }),
      fetchImpl: /** @type {any} */ (fetchImpl),
    });
    expect(prepared).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
