// Purpose: Pin the boundary behaviour of money, cursor, ML-feature, movement and procurement-schema logic that mutation testing showed was unasserted.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Money } from '../../src/domain/money.js';
import { Quantity } from '../../src/domain/quantity.js';
import { anomalyFeatures } from '../../src/integrations/mlFeatureMath.js';
import { applyMovementDelta } from '../../src/modules/inventory/movementMath.js';
import {
  canTransitionPo,
  canTransitionRequisition,
  convertToPoSchema,
  createRequisitionSchema,
  receiveGoodsSchema,
  rejectRequisitionSchema,
  versionedActionSchema,
} from '../../src/modules/procurement/schema.js';
import { computeAvgCostPaise, computeProportionalValuePaise } from '../../src/utils/money.js';
import { decodeCursor, encodeCursor } from '../../src/utils/pagination.js';

const OID = new mongoose.Types.ObjectId().toString();

describe('Money edges', () => {
  it('accepts only three ASCII letters as a currency', () => {
    expect(Money.fromMinor(1, 'eur').currency).toBe('EUR');
    for (const bad of ['AB1', 'AB', 'ABCD', '', 'A-B']) {
      expect(() => Money.fromMinor(1, bad)).toThrow('3-letter code');
    }
    expect(() => Money.fromMinor(1, /** @type {any} */ (123))).toThrow('3-letter code');
  });

  it('names the failure when a subtraction would go negative', () => {
    expect(() => Money.fromMinor(5).subtract(Money.fromMinor(6))).toThrow(
      'Money subtraction would be negative'
    );
    expect(Money.fromMinor(6).subtract(Money.fromMinor(6)).toMinor()).toBe(0);
  });

  it('proportional share of an empty total is zero, never the whole', () => {
    const value = Money.fromMinor(100);
    expect(value.proportional(Quantity.from(5), Quantity.from(0)).toMinor()).toBe(0);
    expect(value.proportional(Quantity.from(0), Quantity.from(0)).toMinor()).toBe(0);
    expect(value.proportional(Quantity.from(9), Quantity.from(4)).toMinor()).toBe(100);
    expect(value.proportional(Quantity.from(4), Quantity.from(4)).toMinor()).toBe(100);
  });
});

describe('money utils', () => {
  it('reports which argument is invalid', () => {
    expect(() => computeAvgCostPaise(-5, 2)).toThrow('totalValuePaise');
    expect(() => computeProportionalValuePaise(-5, 1, 2)).toThrow('totalValuePaise');
  });
});

describe('cursor codec', () => {
  it('round-trips and rejects every malformed payload with INVALID_CURSOR', () => {
    expect(decodeCursor(encodeCursor('abc', 7))).toEqual({ id: 'abc', sortKey: 7 });
    expect(decodeCursor(encodeCursor('é✓', 'k'))).toEqual({ id: 'é✓', sortKey: 'k' });
    const encode = (/** @type {unknown} */ v) =>
      Buffer.from(JSON.stringify(v)).toString('base64url');
    const bad = [
      'not-json!!',
      encode(null),
      encode(5),
      encode('id'),
      encode({ id: '', sortKey: 1 }),
      encode({ id: 'x' }),
      encode({ id: 'x', sortKey: true }),
      encode({ id: 7, sortKey: 1 }),
    ];
    for (const token of bad) {
      expect(() => decodeCursor(token)).toThrow(
        expect.objectContaining({ code: 'INVALID_CURSOR', message: 'Malformed pagination cursor' })
      );
    }
  });
});

describe('anomaly features', () => {
  it('a zero-quantity adjustment is not a negative adjustment', () => {
    const base = {
      movementType: 'adjustment',
      unitCostPaise: null,
      createdAtMs: 0,
      productUnitCostPaise: 100,
      reorderPoint: 5,
      priorQuantityDeltas: [],
    };
    expect(anomalyFeatures({ ...base, quantityDelta: 0 }).isNegativeAdjustment).toBe(0);
    expect(anomalyFeatures({ ...base, quantityDelta: -1 }).isNegativeAdjustment).toBe(1);
  });
});

describe('applyMovementDelta outbound valuation', () => {
  const product = { _id: new mongoose.Types.ObjectId(), unitCostPaise: 999 };
  const balance = () => ({ quantity: 2, totalValuePaise: 105, avgCostPaise: 53 });

  it('an issue reports the running average cost, not the floored proportional share', async () => {
    const source = balance();
    const res = await applyMovementDelta(
      /** @type {any} */ ({
        orgId: OID,
        sourceBalance: source,
        product,
        data: { type: 'issue', quantity: 1 },
      })
    );
    expect(res).toMatchObject({ quantityDelta: -1, unitCostPaise: 53, totalCostPaise: 52 });
    expect(source).toEqual({ quantity: 1, totalValuePaise: 53, avgCostPaise: 53 });
  });

  it('an issue from a zero-average balance prices from the moved value', async () => {
    const source = { quantity: 2, totalValuePaise: 0, avgCostPaise: 0 };
    const res = await applyMovementDelta(
      /** @type {any} */ ({
        orgId: OID,
        sourceBalance: source,
        product,
        data: { type: 'issue', quantity: 1 },
      })
    );
    expect(res.unitCostPaise).toBe(0);
  });

  it('a zero adjustment is an outbound no-op priced at the running average', async () => {
    const source = balance();
    const res = await applyMovementDelta(
      /** @type {any} */ ({
        orgId: OID,
        sourceBalance: source,
        product,
        data: { type: 'adjustment', quantityDelta: 0, unitCostPaise: 777 },
      })
    );
    expect(res).toMatchObject({ quantityDelta: 0, unitCostPaise: 53, totalCostPaise: 0 });
    expect(source).toEqual(balance());
  });

  it('a negative adjustment beyond stock names the adjustment', async () => {
    await expect(
      applyMovementDelta(
        /** @type {any} */ ({
          orgId: OID,
          sourceBalance: balance(),
          product,
          data: { type: 'adjustment', quantityDelta: -3 },
        })
      )
    ).rejects.toThrow('Insufficient stock for adjustment');
  });
});

describe('procurement schemas', () => {
  it('unknown source states allow no transition', () => {
    expect(canTransitionRequisition('NOPE', 'SUBMITTED')).toBe(false);
    expect(canTransitionPo('NOPE', 'RECEIVED')).toBe(false);
  });

  it('accept any version from 1 upward', () => {
    expect(versionedActionSchema.parse({ version: 7 }).version).toBe(7);
    expect(rejectRequisitionSchema.parse({ version: 3 }).version).toBe(3);
    const convert = convertToPoSchema.parse({
      version: 4,
      supplierId: OID,
      expectedDeliveryDate: '2026-02-01',
    });
    expect(convert.version).toBe(4);
    expect(receiveGoodsSchema.safeParse({ version: 0, items: [] }).success).toBe(false);
  });

  it('trims notes and keeps line items intact', () => {
    const req = createRequisitionSchema.parse({
      warehouseId: OID,
      notes: '  urgent  ',
      items: [{ productId: OID, quantity: 2 }],
    });
    expect(req.notes).toBe('urgent');
    const receipt = receiveGoodsSchema.parse({
      version: 2,
      notes: '  dock 3 ',
      items: [{ productId: OID, quantityReceived: 5 }],
    });
    expect(receipt.notes).toBe('dock 3');
    expect(receipt.items).toEqual([{ productId: OID, quantityReceived: 5 }]);
  });

  it('a receipt needs at least one well-formed line', () => {
    expect(receiveGoodsSchema.safeParse({ version: 2, items: [] }).success).toBe(false);
    expect(
      receiveGoodsSchema.safeParse({ version: 2, items: [{ quantityReceived: 5 }] }).success
    ).toBe(false);
    expect(
      receiveGoodsSchema.safeParse({ version: 2, items: [{ productId: OID, quantityReceived: 0 }] })
        .success
    ).toBe(false);
  });
});
