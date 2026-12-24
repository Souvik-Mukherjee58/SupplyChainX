// Purpose: H1 reorder maths: inverse normal, service-level resolution, lead-time default, weekly history, the history-only quantile and the order-up-to quantity.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LEAD_TIME_DAYS,
  DEFAULT_SERVICE_LEVEL,
  MAX_PROTECTION_DAYS,
  computeOrderUpToQty,
  historyLeadTimeDemand,
  leadTimeFor,
  normalQuantile,
  resolveServiceLevel,
  weeklyDemand,
} from '../../src/domain/reorderPolicy.js';

describe('MAX_PROTECTION_DAYS', () => {
  it('is the longest lead time plus the longest review period (R4)', () => {
    expect(MAX_PROTECTION_DAYS).toBe(365 + 90);
  });
});

describe('normalQuantile', () => {
  it.each([
    [0.5, 0],
    [0.8, 0.8416212],
    [0.9, 1.2815516],
    [0.95, 1.6448536],
    [0.99, 2.3263479],
    [0.995, 2.5758293],
    [0.01, -2.3263479],
    [0.3, -0.5244005],
  ])('p=%s gives z=%s', (p, z) => {
    expect(normalQuantile(p)).toBeCloseTo(z, 6);
  });
});

describe('resolveServiceLevel', () => {
  it('prefers the product, then the org, then 95%', () => {
    expect(resolveServiceLevel({ productServiceLevel: 0.99, orgServiceLevel: 0.9 })).toBe(0.99);
    expect(resolveServiceLevel({ productServiceLevel: null, orgServiceLevel: 0.9 })).toBe(0.9);
    expect(resolveServiceLevel({})).toBe(DEFAULT_SERVICE_LEVEL);
  });
});

describe('leadTimeFor', () => {
  it('uses the supplier lead time, from one day up', () => {
    expect(leadTimeFor({ leadTimeDays: 5 })).toEqual({ leadTimeDays: 5, leadTimeDefaulted: false });
    expect(leadTimeFor({ leadTimeDays: 1 })).toEqual({ leadTimeDays: 1, leadTimeDefaulted: false });
  });
  it.each([
    [null],
    [undefined],
    [{}],
    [{ leadTimeDays: null }],
    [{ leadTimeDays: 0 }],
    [{ leadTimeDays: '9' }],
  ])('defaults and flags when there is no usable lead time (%j)', (supplier) => {
    expect(leadTimeFor(supplier)).toEqual({
      leadTimeDays: DEFAULT_LEAD_TIME_DAYS,
      leadTimeDefaulted: true,
    });
  });
});

describe('weeklyDemand', () => {
  it('sums complete days into 7-day buckets ending yesterday (R7), oldest first', () => {
    const now = new Date('2026-03-01T12:00:00Z');
    const daily = [
      { date: '2026-02-01', quantity: 3 },
      { date: '2026-02-03', quantity: 2 },
      { date: '2026-02-20', quantity: 7 },
    ];
    // Buckets: 1-7 Feb, 8-14 Feb, 15-21 Feb, 22-28 Feb.
    expect(weeklyDemand(daily, now)).toEqual([5, 0, 7, 0]);
    expect(weeklyDemand([], now)).toEqual([]);
    // Today (incomplete) and later days (clock skew) are not in a complete bucket.
    expect(
      weeklyDemand(
        [...daily, { date: '2026-03-01', quantity: 9 }, { date: '2026-03-20', quantity: 1 }],
        now
      )
    ).toEqual([5, 0, 7, 0]);
  });

  it('does not count a partly elapsed week as a full one (R7)', () => {
    // 7 a day for four weeks, asked early on the next day: four full buckets of 49.
    const now = new Date('2026-03-01T00:30:00Z');
    const daily = Array.from({ length: 28 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10),
      quantity: 7,
    }));
    expect(weeklyDemand(daily, now)).toEqual([49, 49, 49, 49]);
  });
});

describe('historyLeadTimeDemand', () => {
  // Four whole weeks from 1 Feb: the current week is the one starting 22 Feb.
  const now = new Date('2026-02-28T12:00:00Z');
  it('is mean + z * sd of weekly demand scaled to the protection period', () => {
    // Weeks: 10, 20, 10, 20 -> mean 15, sd 5.7735; two weeks of protection.
    const daily = [
      { date: '2026-02-01', quantity: 10 },
      { date: '2026-02-08', quantity: 20 },
      { date: '2026-02-15', quantity: 10 },
      { date: '2026-02-22', quantity: 20 },
    ];
    const r = historyLeadTimeDemand({
      daily,
      protectionDays: 14,
      serviceLevel: 0.95,
      fallbackDailyRate: 1,
      safetyStock: 5,
      now,
    });
    expect(r.method).toBe('normal_history');
    expect(r.mean).toBe(30);
    expect(r.quantile).toBeCloseTo(30 + 1.6448536 * 5.7735027 * Math.SQRT2, 1);
  });
  it('adds the safety stock to the mean when there is too little history to measure spread', () => {
    const r = historyLeadTimeDemand({
      daily: [
        { date: '2026-02-17', quantity: 6 },
        { date: '2026-02-24', quantity: 6 },
      ],
      protectionDays: 14,
      serviceLevel: 0.95,
      fallbackDailyRate: 1,
      safetyStock: 5,
      now,
    });
    expect(r).toEqual({ mean: 12, quantile: 17, method: 'mean_plus_safety_stock' });
  });
  it('a short history averages over the 7-day periods since the first issue, today included', () => {
    // First issue 7 days before today: day 1 to day 8 spans two periods, so 14 units is 7 a week.
    const r = historyLeadTimeDemand({
      daily: [{ date: '2026-02-21', quantity: 14 }],
      protectionDays: 7,
      serviceLevel: 0.95,
      fallbackDailyRate: 1,
      safetyStock: 0,
      now: new Date('2026-02-28T12:00:00Z'),
    });
    expect(r).toEqual({ mean: 7, quantile: 7, method: 'mean_plus_safety_stock' });
  });
  it('uses the fallback rate plus safety stock when there is no history', () => {
    const r = historyLeadTimeDemand({
      daily: [],
      protectionDays: 21,
      serviceLevel: 0.95,
      fallbackDailyRate: 2,
      safetyStock: 5,
      now,
    });
    expect(r).toEqual({ mean: 42, quantile: 47, method: 'mean_plus_safety_stock' });
  });
});

describe('computeOrderUpToQty', () => {
  it('orders up to the level, rounded up, after stock on hand and on order', () => {
    const r = computeOrderUpToQty({ currentStock: 7, reorderLevel: 30.2, onOrderQty: 4 });
    expect(r).toMatchObject({
      suggestedQty: 20,
      reorderLevel: 31,
      coveredByOnOrder: false,
      coveredByStock: false,
    });
    expect(r.explanation).toContain(
      'Suggested qty = reorderLevel(31) - currentStock(7) - onOrder(4) = 20'
    );
  });
  it('orders nothing when stock on order covers the level', () => {
    const r = computeOrderUpToQty({ currentStock: 7, reorderLevel: 20, onOrderQty: 13 });
    expect(r).toMatchObject({ suggestedQty: 0, coveredByOnOrder: true, coveredByStock: false });
  });
  it('orders nothing when stock on hand covers the level', () => {
    const r = computeOrderUpToQty({ currentStock: 40, reorderLevel: 20 });
    expect(r).toMatchObject({ suggestedQty: 0, coveredByOnOrder: false, coveredByStock: true });
    const atLevel = computeOrderUpToQty({ currentStock: 20, reorderLevel: 20 });
    expect(atLevel).toMatchObject({ suggestedQty: 0, coveredByStock: true });
  });
});
