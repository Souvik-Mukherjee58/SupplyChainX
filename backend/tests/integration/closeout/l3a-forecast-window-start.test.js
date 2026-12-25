// Purpose: overnight-5 L4/audit-3 L3. A forecast is scored over the period it covers: from its first point's date (the Monday of the week it was made in) for horizonDays, not from the moment it was requested.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { analyticsRepository } from '../../../src/modules/analytics/repository.js';
import { StockMovement } from '../../../src/modules/inventory/model.js';

const DAY = 86400000;

describe('forecast scoring window (audit-3 L3)', () => {
  it('starts at the first forecast point and lasts horizonDays', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    const warehouseId = new mongoose.Types.ObjectId();
    const created = new Date(Date.now() - 20 * DAY);
    const firstPoint = new Date(created.getTime() - 2 * DAY);
    await PredictionLog.insertMany([
      {
        orgId,
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'xgboost',
        entityType: 'product',
        entityId: String(productId),
        inputsHash: 'h',
        inputs: {},
        output: {
          totalPredictedQty: 7,
          horizonDays: 14,
          forecast: [{ date: firstPoint.toISOString().slice(0, 10), predictedQty: 7 }],
          targetEndDate: new Date(created.getTime() + 14 * DAY),
          warehouseId: null,
        },
        createdAt: created,
      },
    ]);
    const issue = (/** @type {number} */ qty, /** @type {Date} */ at) => ({
      orgId,
      productId,
      warehouseId,
      type: 'issue',
      quantityDelta: -qty,
      createdAt: at,
    });
    await StockMovement.collection.insertMany([
      // Inside the forecast's period, before it was requested.
      issue(7, new Date(created.getTime() - DAY)),
      // After the forecast's period, inside [requested, requested + 14 days].
      issue(100, new Date(created.getTime() + 13 * DAY)),
    ]);
    const { totals, kpis } = await analyticsRepository.aggregateAnalytics({ orgId });
    expect(totals.forecastActualSum).toBe(7);
    expect(kpis.forecastAccuracyRate).toBe(1);
  });
});
