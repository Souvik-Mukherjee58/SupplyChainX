// Purpose: B7 follow-up. The detection script lists records whose cost or stock setting is 0 (possible leftovers of blank form fields saved as 0 before ADR-036), grouped by org, and never writes anything.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { findZeroValueRecords } from '../../scripts/audit/findZeroValueRecords.js';

const oid = () => new mongoose.Types.ObjectId();
const col = (/** @type {string} */ name) => mongoose.connection.collection(name);

async function snapshot() {
  const names = ['stockmovements', 'requisitions', 'purchaseorders', 'products', 'warehouses'];
  const out = {};
  for (const n of names) out[n] = await col(n).find({}).sort({ _id: 1 }).toArray();
  return out;
}

describe('zero-value record detection (B7 follow-up)', () => {
  it('reports each kind of zero-value record by org and writes nothing', async () => {
    const orgA = oid();
    const orgB = oid();
    const at = new Date('2026-10-01T00:00:00Z');
    await col('stockmovements').insertMany([
      { orgId: orgA, type: 'receipt', unitCostPaise: 0, quantityDelta: 5, createdAt: at },
      { orgId: orgA, type: 'adjustment', unitCostPaise: 0, quantityDelta: 2, createdAt: at },
      { orgId: orgB, type: 'receipt', unitCostPaise: 0, quantityDelta: 1, createdAt: at },
      // Not candidates: a priced receipt, and an issue (its cost is derived, not typed).
      { orgId: orgA, type: 'receipt', unitCostPaise: 250, quantityDelta: 5, createdAt: at },
      { orgId: orgA, type: 'issue', unitCostPaise: 0, quantityDelta: -1, createdAt: at },
    ]);
    await col('requisitions').insertMany([
      {
        orgId: orgA,
        reqNumber: 'R-1',
        items: [{ unitCostPaise: 0 }, { unitCostPaise: 100 }],
        createdAt: at,
      },
      { orgId: orgA, reqNumber: 'R-2', items: [{ unitCostPaise: 100 }], createdAt: at },
    ]);
    await col('purchaseorders').insertOne({
      orgId: orgB,
      poNumber: 'P-1',
      items: [{ unitCostPaise: 0 }],
      createdAt: at,
    });
    await col('products').insertMany([
      { orgId: orgA, sku: 'Z-COST', unitCostPaise: 0, reorderPoint: 10, createdAt: at },
      { orgId: orgA, sku: 'Z-ROP', unitCostPaise: 100, reorderPoint: 0, createdAt: at },
      { orgId: orgA, sku: 'OK', unitCostPaise: 100, reorderPoint: 10, createdAt: at },
    ]);
    await col('warehouses').insertOne({ orgId: orgB, code: 'W0', capacityUnits: 0, createdAt: at });

    const before = await snapshot();
    const report = await findZeroValueRecords({ sampleLimit: 1 });
    expect(await snapshot()).toEqual(before);

    const by = Object.fromEntries(report.map((r) => [r.name, r]));
    expect(by.stock_movements_zero_cost).toMatchObject({
      count: 3,
      byOrg: { [String(orgA)]: 2, [String(orgB)]: 1 },
    });
    expect(by.stock_movements_zero_cost.sample).toHaveLength(1);
    expect(by.requisition_lines_zero_cost).toMatchObject({
      count: 1,
      byOrg: { [String(orgA)]: 1 },
    });
    expect(by.purchase_order_lines_zero_cost).toMatchObject({
      count: 1,
      byOrg: { [String(orgB)]: 1 },
    });
    expect(by.products_zero_cost.count).toBe(1);
    expect(by.products_zero_reorder_point.count).toBe(1);
    expect(by.warehouses_zero_capacity.count).toBe(1);
    for (const r of report) expect(typeof r.effect).toBe('string');
  });

  it('an empty database reports zero everywhere', async () => {
    const report = await findZeroValueRecords();
    expect(report.every((r) => r.count === 0 && r.sample.length === 0)).toBe(true);
  });
});
