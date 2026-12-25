// Purpose: overnight-5 L4/G15. An anomaly check scores a movement against the movements before it, even when it runs late (a retry or a DLQ replay): movements made after the scored one are not in its history.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockMovement } from '../../../src/modules/inventory/model.js';
import { inventoryRepository } from '../../../src/modules/inventory/repository.js';
import { computeMovementFeatures } from '../../../src/workflows/anomalyFeatureHelpers.js';

afterEach(() => vi.restoreAllMocks());

describe('anomaly feature history (G15)', () => {
  it('leaves out movements made after the one being scored', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const at = (/** @type {number} */ minutes) =>
      new Date(Date.parse('2026-05-01T12:00:00Z') + minutes * 60_000);
    const movement = (/** @type {number} */ qty, /** @type {number} */ minutes) => ({
      _id: new mongoose.Types.ObjectId(),
      orgId,
      productId,
      warehouseId,
      type: 'issue',
      quantityDelta: qty,
      unitCostPaise: 100,
      totalCostPaise: Math.abs(qty) * 100,
      createdAt: at(minutes),
    });
    const scored = movement(-3, 0);
    await StockMovement.collection.insertMany([movement(-5, -60), scored, movement(-999, 30)]);
    const read = vi.spyOn(inventoryRepository, 'findRecentMovementsByProduct');

    await computeMovementFeatures({
      orgId,
      movement: scored,
      product: { _id: productId, unitCostPaise: 100, reorderPoint: 10 },
      session: null,
    });
    const history = await read.mock.results[0]?.value;
    expect(history.map((/** @type {any} */ m) => m.quantityDelta)).toEqual([-5]);
  });
});
