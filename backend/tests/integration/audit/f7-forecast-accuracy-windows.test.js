// Purpose: J5 / audit-1 F7. Forecast accuracy compares like with like: a forecast whose window is still open is scored against the forecast for the elapsed part of the window, not its full horizon, and a forecast made for one warehouse is scored against that warehouse's demand even when no warehouse filter is selected.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { analyticsRepository } from '../../../src/modules/analytics/repository.js';
import { StockMovement } from '../../../src/modules/inventory/model.js';

const DAY = 86400000;
const oid = () => new mongoose.Types.ObjectId();

/** @param {{ orgId: any, productId: any, warehouseId: string | null, predicted: number, created: Date, days: number }} p */
const forecastLog = ({ orgId, productId, warehouseId, predicted, created, days }) => ({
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
    targetEndDate: new Date(created.getTime() + days * DAY),
    warehouseId,
  },
  createdAt: created,
});

/** @param {{ orgId: any, productId: any, warehouseId: any, qty: number, at: Date }} p */
const issue = ({ orgId, productId, warehouseId, qty, at }) => ({
  orgId,
  productId,
  warehouseId,
  type: 'issue',
  quantityDelta: -qty,
  createdAt: at,
});

describe('forecast accuracy windows (F7)', () => {
  it('scores an open 28-day forecast against the 3 days that have passed', async () => {
    const orgId = oid();
    const productId = oid();
    const wh = oid();
    const created = new Date(Date.now() - 3 * DAY);
    await PredictionLog.insertMany([
      forecastLog({ orgId, productId, warehouseId: String(wh), predicted: 280, created, days: 28 }),
    ]);
    await StockMovement.collection.insertMany([
      issue({ orgId, productId, warehouseId: wh, qty: 30, at: new Date(created.getTime() + DAY) }),
    ]);
    const { totals, kpis } = await analyticsRepository.aggregateAnalytics({ orgId });
    expect(totals.evaluatedForecastCount).toBe(1);
    expect(totals.forecastPredictedSum).toBeCloseTo(30, 0);
    expect(kpis.forecastAccuracyRate).toBeGreaterThan(0.95);
  });

  it('without a warehouse filter, a warehouse forecast is scored against its own warehouse', async () => {
    const orgId = oid();
    const productId = oid();
    const [wh1, wh2] = [oid(), oid()];
    const created = new Date(Date.now() - 10 * DAY);
    await PredictionLog.insertMany([
      forecastLog({ orgId, productId, warehouseId: String(wh1), predicted: 70, created, days: 7 }),
    ]);
    await StockMovement.collection.insertMany([
      issue({ orgId, productId, warehouseId: wh1, qty: 70, at: new Date(created.getTime() + DAY) }),
      issue({
        orgId,
        productId,
        warehouseId: wh2,
        qty: 500,
        at: new Date(created.getTime() + DAY),
      }),
    ]);
    const { totals, kpis } = await analyticsRepository.aggregateAnalytics({ orgId });
    expect(totals.forecastActualSum).toBe(70);
    expect(kpis.forecastAccuracyRate).toBe(1);
  });
});
