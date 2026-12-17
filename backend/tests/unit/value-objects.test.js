// Purpose: Pin Money, Quantity, DateRange, and branded-id invariants that ledger and auth code rely on.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DateRange } from '../../src/domain/dateRange.js';
import { Money } from '../../src/domain/money.js';
import { Quantity } from '../../src/domain/quantity.js';
import { OrgId, ShipmentId, SkuId, UserId, WarehouseId } from '@supplychainx/shared/ids';

describe('Money', () => {
  it('rejects negative, fractional, unsafe, and non-ISO inputs', () => {
    expect(() => Money.fromMinor(-1)).toThrow('non-negative integer');
    expect(() => Money.fromMinor(1.5)).toThrow('non-negative integer');
    expect(() => Money.fromMinor(Number.MAX_SAFE_INTEGER + 1)).toThrow('non-negative integer');
    expect(() => Money.fromMinor(1, 'RUPEE')).toThrow('3-letter code');
  });

  it('defaults to INR and upper-cases the currency', () => {
    expect(Money.fromMinor(5).currency).toBe('INR');
    expect(Money.fromMinor(5, 'usd').currency).toBe('USD');
  });

  it('is immutable', () => {
    const m = Money.fromMinor(10);
    expect(Object.isFrozen(m)).toBe(true);
    expect(m.add(Money.fromMinor(5)).toMinor()).toBe(15);
    expect(m.toMinor()).toBe(10);
  });

  it('multiplies by a quantity exactly', () => {
    expect(Money.fromMinor(1999).times(Quantity.from(3)).toMinor()).toBe(5997);
    expect(Money.fromMinor(1999).times(Quantity.from(0)).toMinor()).toBe(0);
  });

  it('adds and subtracts within one currency only', () => {
    expect(Money.fromMinor(10).add(Money.fromMinor(7)).toMinor()).toBe(17);
    expect(Money.fromMinor(10).subtract(Money.fromMinor(7)).toMinor()).toBe(3);
    expect(Money.fromMinor(10).subtract(Money.fromMinor(10)).toMinor()).toBe(0);
    expect(() => Money.fromMinor(10).subtract(Money.fromMinor(11))).toThrow('negative');
    expect(() => Money.fromMinor(10).add(Money.fromMinor(1, 'USD'))).toThrow('Currency mismatch');
    expect(() => Money.fromMinor(10).subtract(Money.fromMinor(1, 'USD'))).toThrow(
      'Currency mismatch'
    );
  });

  it('averagePer rounds half up and returns zero for an empty quantity', () => {
    expect(Money.fromMinor(10).averagePer(Quantity.from(4)).toMinor()).toBe(3); // 2.5 -> 3
    expect(Money.fromMinor(9).averagePer(Quantity.from(4)).toMinor()).toBe(2); // 2.25 -> 2
    expect(Money.fromMinor(11).averagePer(Quantity.from(4)).toMinor()).toBe(3); // 2.75 -> 3
    expect(Money.fromMinor(10).averagePer(Quantity.from(0)).toMinor()).toBe(0);
  });

  it('proportional floors the share and caps at the whole', () => {
    expect(Money.fromMinor(100).proportional(Quantity.from(1), Quantity.from(3)).toMinor()).toBe(
      33
    );
    expect(Money.fromMinor(100).proportional(Quantity.from(3), Quantity.from(3)).toMinor()).toBe(
      100
    );
    expect(Money.fromMinor(100).proportional(Quantity.from(5), Quantity.from(3)).toMinor()).toBe(
      100
    );
    expect(Money.fromMinor(100).proportional(Quantity.from(0), Quantity.from(3)).toMinor()).toBe(0);
    expect(Money.fromMinor(100).proportional(Quantity.from(1), Quantity.from(0)).toMinor()).toBe(0);
  });

  it('proportional shares of a split never exceed the whole (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        (minor, total, takeRaw) => {
          const take = Math.min(takeRaw, total);
          const whole = Money.fromMinor(minor);
          const part = whole.proportional(Quantity.from(take), Quantity.from(total));
          const rest = whole.subtract(part);
          expect(part.add(rest).toMinor()).toBe(minor);
          expect(part.toMinor()).toBeLessThanOrEqual(minor);
        }
      )
    );
  });
});

describe('Quantity', () => {
  it('rejects negative and fractional counts', () => {
    expect(() => Quantity.from(-1)).toThrow('non-negative integer');
    expect(() => Quantity.from(0.5)).toThrow('non-negative integer');
  });

  it('adds, subtracts, and compares', () => {
    const five = Quantity.from(5);
    expect(five.add(Quantity.from(2)).toNumber()).toBe(7);
    expect(five.subtract(Quantity.from(5)).toNumber()).toBe(0);
    expect(() => five.subtract(Quantity.from(6))).toThrow('would be negative');
    expect(five.isLessThan(Quantity.from(6))).toBe(true);
    expect(five.isLessThan(Quantity.from(5))).toBe(false);
    expect(Object.isFrozen(five)).toBe(true);
  });

  it('uses the catalogued error codes', () => {
    expect(() => Quantity.from(-1)).toThrow(expect.objectContaining({ code: 'INVALID_QUANTITY' }));
    expect(() => Quantity.from(1).subtract(Quantity.from(2))).toThrow(
      expect.objectContaining({ code: 'INSUFFICIENT_STOCK', statusCode: 400 })
    );
  });
});

describe('DateRange', () => {
  it('accepts an inclusive range and counts UTC days', () => {
    const range = DateRange.from('2026-01-01T00:00:00Z', '2026-01-07T00:00:00Z');
    expect(range.dayCount()).toBe(7);
    expect(range.contains(new Date('2026-01-01T00:00:00Z'))).toBe(true);
    expect(range.contains(new Date('2026-01-07T00:00:00Z'))).toBe(true);
    expect(range.contains(new Date('2026-01-08T00:00:00Z'))).toBe(false);
    expect(range.contains(new Date('2025-12-31T23:59:59Z'))).toBe(false);
    expect(Object.isFrozen(range)).toBe(true);
  });

  it('accepts a single-instant range', () => {
    expect(DateRange.from(0, 0).dayCount()).toBe(1);
  });

  it('trailingDays ends at now and starts exactly N UTC days earlier', () => {
    const now = new Date('2026-03-01T12:00:00Z');
    const range = DateRange.trailingDays(90, now);
    expect(range.end).toBe(now);
    const legacy = new Date(now);
    legacy.setUTCDate(legacy.getUTCDate() - 90);
    expect(range.start.getTime()).toBe(legacy.getTime());
    expect(DateRange.trailingDays(0, now).start.getTime()).toBe(now.getTime());
    expect(() => DateRange.trailingDays(-1, now)).toThrow('non-negative integer');
    expect(() => DateRange.trailingDays(1.5, now)).toThrow('non-negative integer');
  });

  it('rejects invalid or inverted bounds', () => {
    expect(() => DateRange.from('nope', '2026-01-01')).toThrow('start is invalid');
    expect(() => DateRange.from('2026-01-01', 'nope')).toThrow('end is invalid');
    expect(() => DateRange.from('2026-01-02', '2026-01-01')).toThrow('on or after start');
    expect(() => DateRange.from('2026-01-02', '2026-01-01')).toThrow(
      expect.objectContaining({ code: 'INVALID_DATE_RANGE' })
    );
  });
});

describe('branded ids', () => {
  const objectId = '65a1f0c2b3d4e5f6a7b8c9d0';

  it.each([
    ['OrgId', OrgId],
    ['UserId', UserId],
    ['WarehouseId', WarehouseId],
    ['ShipmentId', ShipmentId],
  ])('%s accepts an ObjectId hex string and rejects empty or malformed values', (label, make) => {
    expect(make(objectId)).toBe(objectId);
    expect(() => make('')).toThrow(`${label} is not a valid identifier`);
    expect(() => make(undefined)).toThrow(`${label} is not a valid identifier`);
    expect(() => make('has space')).toThrow(`${label} is not a valid identifier`);
    expect(() => make('x'.repeat(65))).toThrow(`${label} is not a valid identifier`);
  });

  it('SkuId accepts SKU codes and rejects colons and over-long values', () => {
    expect(SkuId('SKU-001.A')).toBe('SKU-001.A');
    expect(() => SkuId('SKU:1')).toThrow('SkuId is not a valid identifier');
    expect(() => SkuId('S'.repeat(49))).toThrow('SkuId is not a valid identifier');
  });

  it('names the thrown error with the catalogued code', () => {
    expect(() => OrgId('')).toThrow(expect.objectContaining({ name: 'INVALID_BRAND_ID' }));
  });

  it('stringifies non-string inputs before validation', () => {
    expect(OrgId(12345)).toBe('12345');
  });
});
