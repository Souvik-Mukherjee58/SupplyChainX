// Purpose: overnight-7 E2. Forecast chart mapping: every plotted week has a valid 80% interval, or no band is drawn at all (never a misleading partial band).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MIN_HISTORY_WEEKS,
  RELIABLE_HISTORY_WEEKS,
  forecastChartData,
} from '../../src/utils/forecastChartData.js';

const pt = (over = {}) => ({
  date: '2026-12-21',
  predictedQty: 3,
  lowerBound: 1,
  upperBound: 5,
  ...over,
});

describe('forecastChartData (E2)', () => {
  it('maps every week with a valid interval and draws the band', () => {
    const { rows, hasBand } = forecastChartData([
      pt(),
      pt({ date: '2026-12-28', predictedQty: 0, lowerBound: 0, upperBound: 3.99 }),
    ]);
    expect(hasBand).toBe(true);
    expect(rows).toEqual([
      { date: '2026-12-21', predictedQty: 3, interval: [1, 5] },
      { date: '2026-12-28', predictedQty: 0, interval: [0, 3.99] },
    ]);
  });

  it('accepts a zero-width interval at the prediction', () => {
    expect(forecastChartData([pt({ lowerBound: 3, upperBound: 3 })]).hasBand).toBe(true);
  });

  it.each([
    ['a missing lower bound', { lowerBound: undefined }],
    ['a missing upper bound', { upperBound: undefined }],
    ['a null bound', { upperBound: null }],
    ['a non-numeric bound', { lowerBound: '1' }],
    ['a non-finite bound', { upperBound: Number.POSITIVE_INFINITY }],
    ['bounds in the wrong order', { lowerBound: 5, upperBound: 1 }],
    ['a lower bound above the prediction', { lowerBound: 4 }],
    ['an upper bound below the prediction', { upperBound: 2 }],
  ])('draws no band when one week has %s', (_label, over) => {
    const { rows, hasBand } = forecastChartData([pt({ date: '2026-12-14' }), pt(over)]);
    expect(hasBand).toBe(false);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ date: '2026-12-14', predictedQty: 3, interval: [1, 5] });
    expect(rows[1]?.interval).toBeNull();
    expect(rows[1]?.predictedQty).toBe(3);
  });

  it('leaves out weeks without a numeric prediction', () => {
    const { rows, hasBand } = forecastChartData([
      pt({ predictedQty: null }),
      pt({ date: '2026-12-28' }),
    ]);
    expect(rows.map((r) => r.date)).toEqual(['2026-12-28']);
    expect(hasBand).toBe(true);
  });

  it('has no band and no rows for an empty or missing forecast', () => {
    expect(forecastChartData([])).toEqual({ rows: [], hasBand: false });
    expect(forecastChartData(undefined)).toEqual({ rows: [], hasBand: false });
  });

  it('uses the same history thresholds as the ML service', () => {
    const src = readFileSync(
      join(import.meta.dirname, '../../../ml-service/app/demand_forecast.py'),
      'utf8'
    );
    expect(src).toContain(`MIN_HISTORY_WEEKS = ${MIN_HISTORY_WEEKS}\n`);
    expect(src).toContain(`FULL_HISTORY_WEEKS = ${RELIABLE_HISTORY_WEEKS}\n`);
  });
});
