// Purpose: overnight-5 L4/audit-3 L4. An open forecast window is scored against the share of the forecast for its elapsed days whether or not anything has sold yet: leaving out the windows with no sales so far would hide over-forecasts and push the accuracy rate up.
import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PredictionLog } from '../../../src/modules/anomalies/model.js';
import { analyticsRepository } from '../../../src/modules/analytics/repository.js';

const DAY = 86400000;

describe('open forecast windows without sales (audit-3 L4)', () => {
  it('are scored, as an over-forecast', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const created = new Date(Date.now() - 3 * DAY);
    await PredictionLog.insertMany([
      {
        orgId,
        modelName: 'demand_forecast',
        modelVersion: 'v1',
        algorithm: 'xgboost',
        entityType: 'product',
        entityId: String(new mongoose.Types.ObjectId()),
        inputsHash: 'h',
        inputs: {},
        output: {
          totalPredictedQty: 280,
          forecast: [{ date: '2026-12-28', predictedQty: 70 }],
          targetEndDate: new Date(created.getTime() + 28 * DAY),
          warehouseId: null,
        },
        createdAt: created,
      },
    ]);
    const { totals, kpis } = await analyticsRepository.aggregateAnalytics({ orgId });
    expect(totals.evaluatedForecastCount).toBe(1);
    expect(totals.forecastActualSum).toBe(0);
    expect(kpis.forecastAccuracyRate).toBe(0);
  });
});
