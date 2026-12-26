// Purpose: overnight-7 E1. A rate with nothing to measure (an empty denominator) is null, "not measurable", not 0%; a real 0% (one late delivery out of one) stays 0; the CSV export writes N/A for null.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ratio } from '../../../src/modules/analytics/accuracy.repository.js';
import { analyticsRepository } from '../../../src/modules/analytics/repository.js';
import { analyticsService } from '../../../src/modules/analytics/service.js';
import { Shipment } from '../../../src/modules/shipments/model.js';

const oid = () => new mongoose.Types.ObjectId();

describe('rates with nothing to measure (E1)', () => {
  it('ratio is null for an empty denominator and a real number otherwise', () => {
    expect(ratio(0, 0)).toBeNull();
    expect(ratio(3, 0)).toBeNull();
    expect(ratio(0, 4)).toBe(0);
    expect(ratio(1, 3)).toBe(0.3333);
  });

  it('an empty org has null rates, not 0', async () => {
    const { kpis } = await analyticsRepository.aggregateAnalytics({ orgId: oid() });
    expect(kpis.stockoutRate).toBeNull();
    expect(kpis.fulfilmentRate).toBeNull();
    expect(kpis.fillRate).toBeNull();
    expect(kpis.onTimeDeliveryRate).toBeNull();
    expect(kpis.inventoryTurnover).toBeNull();
    expect(kpis.forecastAccuracyRate).toBeNull();
  });

  it('one late delivery out of one is a real 0%', async () => {
    const orgId = oid();
    await Shipment.collection.insertOne({
      orgId,
      purchaseOrderId: oid(),
      supplierId: oid(),
      warehouseId: oid(),
      carrierCode: 'SIM',
      status: 'DELIVERED',
      delayed: true,
      deliveredAt: new Date('2026-06-12T00:00:00Z'),
      expectedDeliveryDate: new Date('2026-06-09T00:00:00Z'),
      createdAt: new Date(),
    });
    const { kpis, totals } = await analyticsRepository.aggregateAnalytics({ orgId });
    expect(totals.deliveredShipments).toBe(1);
    expect(kpis.onTimeDeliveryRate).toBe(0);
  });

  it('the CSV export writes N/A for rates with nothing to measure', async () => {
    const csv = await analyticsService.exportCsv({ orgId: oid() });
    for (const metric of [
      'inventoryTurnover',
      'stockoutRate',
      'fulfilmentRate',
      'onTimeDeliveryRate',
      'forecastAccuracyRate',
    ]) {
      expect(csv).toContain(`\n${metric},N/A,kpi\n`);
    }
    expect(csv).toContain('\ndeliveredShipments,0,totals\n');
  });
});
