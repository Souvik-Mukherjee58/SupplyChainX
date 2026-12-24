// Purpose: Audit A9. Analytics computes forecast accuracy with one aggregation however many prediction logs there are (not one per log), counts on-time shipments and delay-prediction hits in the database instead of loading every document, and scores only forecasts of the selected warehouse.
import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { analyticsRepository } from '../../../src/modules/analytics/repository.js';
import { StockMovement } from '../../../src/modules/inventory/model.js';
import { Shipment } from '../../../src/modules/shipments/model.js';

afterEach(() => {
  vi.restoreAllMocks();
});

const oid = () => new mongoose.Types.ObjectId();

/** @param {{ orgId: any, productId: any, warehouseId: string | null, predicted: number, created: Date }} p */
const forecastLog = ({ orgId, productId, warehouseId, predicted, created }) => ({
  orgId,
  modelName: 'demand_forecast',
  modelVersion: 'v1',
  algorithm: 'xgboost',
  entityType: 'product',
  entityId: String(productId),
  inputsHash: 'h',
  inputs: {},
  output: {
    totalPredictedQty: predicted,
    targetEndDate: new Date(created.getTime() + 7 * 86400000),
    warehouseId,
  },
  createdAt: created,
});

describe('analytics queries (A9)', () => {
  it('scores forecasts with one aggregation and only for the selected warehouse', async () => {
    const orgId = oid();
    const wh = oid();
    const created = new Date(Date.now() - 30 * 86400000);
    const products = [oid(), oid(), oid(), oid(), oid()];
    await PredictionLog.insertMany([
      ...products.map((p) =>
        forecastLog({ orgId, productId: p, warehouseId: String(wh), predicted: 10, created })
      ),
      // An org-wide forecast is not scored against one warehouse's demand.
      forecastLog({ orgId, productId: products[0], warehouseId: null, predicted: 1000, created }),
    ]);
    await StockMovement.collection.insertMany(
      products.map((p) => ({
        orgId,
        productId: p,
        warehouseId: wh,
        type: 'issue',
        quantityDelta: -8,
        createdAt: new Date(created.getTime() + 86400000),
      }))
    );
    const aggregate = vi.spyOn(StockMovement, 'aggregate');

    const result = await analyticsRepository.aggregateAnalytics({ orgId, warehouseId: String(wh) });

    expect(result.totals).toMatchObject({
      evaluatedForecastCount: 5,
      forecastPredictedSum: 50,
      forecastActualSum: 40,
    });
    // One for the forecast actuals at most, plus the COGS query that analytics already ran.
    const forecastCalls = aggregate.mock.calls.filter((c) =>
      JSON.stringify(c[0]).includes('$facet')
    );
    expect(forecastCalls.length).toBeLessThanOrEqual(1);
    expect(aggregate.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('counts on-time shipments and delay-prediction hits without loading every document', async () => {
    const orgId = oid();
    const due = new Date('2026-06-10T00:00:00Z');
    const ship = (/** @type {Date} */ deliveredAt, /** @type {boolean} */ delayed) => ({
      orgId,
      shipmentNumber: `S-${Math.random()}`,
      purchaseOrderId: oid(),
      supplierId: oid(),
      warehouseId: oid(),
      carrierCode: 'SIM',
      status: 'DELIVERED',
      delayed,
      deliveredAt,
      expectedDeliveryDate: due,
    });
    await Shipment.collection.insertMany([
      ship(new Date('2026-06-09T00:00:00Z'), false),
      ship(new Date('2026-06-12T00:00:00Z'), false),
      ship(new Date('2026-06-08T00:00:00Z'), true),
    ]);
    const delayLog = (/** @type {boolean} */ predicted, /** @type {boolean} */ actual) => ({
      orgId,
      modelName: 'delivery_delay',
      modelVersion: 'v1',
      algorithm: 'lr',
      entityType: 'shipment',
      entityId: String(oid()),
      inputsHash: 'h',
      inputs: {},
      output: { predictedDelayed: predicted },
      actualOutcome: { delayed: actual },
    });
    await PredictionLog.insertMany([
      delayLog(true, true),
      delayLog(false, true),
      delayLog(false, false),
    ]);
    const shipmentFind = vi.spyOn(Shipment, 'find');
    const logFind = vi.spyOn(PredictionLog, 'find');

    const result = await analyticsRepository.aggregateAnalytics({ orgId });

    expect(result.totals).toMatchObject({
      deliveredShipments: 3,
      onTimeShipments: 1,
      evaluatedDelayPredictions: 3,
    });
    expect(result.kpis.deliveryDelayAccuracyRate).toBeCloseTo(2 / 3, 4);
    expect(shipmentFind).not.toHaveBeenCalled();
    expect(
      logFind.mock.calls.filter((c) => JSON.stringify(c[0]).includes('delivery_delay'))
    ).toHaveLength(0);
  });
});
