import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import mongoose from 'mongoose';
import { vi } from 'vitest';
import {
  assertNonNegativeInt,
  computeAvgCostPaise,
  computeLineTotalPaise,
  computeProportionalValuePaise,
} from '../../src/utils/money.js';
import {
  buildCursorPage,
  buildPaginationMeta,
  decodeCursor,
  encodeCursor,
} from '../../src/utils/pagination.js';
import { applyMovementDelta } from '../../src/modules/inventory/movementMath.js';
import { inventoryRepository } from '../../src/modules/inventory/repository.js';
import { warehouseRepository } from '../../src/modules/warehouses/repository.js';

describe('Property-based invariants (fast-check)', () => {
  describe('Money arithmetic & integer paise conservation', () => {
    it('maintains safe integer exactness and commutativity for line totals', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 100000 }),
          fc.integer({ min: 0, max: 1000000 }),
          (qty, unitCostPaise) => {
            const total = computeLineTotalPaise(qty, unitCostPaise);
            expect(Number.isSafeInteger(total)).toBe(true);
            expect(total).toBe(qty * unitCostPaise);
            expect(total).toBe(computeLineTotalPaise(unitCostPaise, qty));
            if (qty === 0 || unitCostPaise === 0) {
              expect(total).toBe(0);
            } else {
              expect(total).toBeGreaterThanOrEqual(qty);
            }
          }
        )
      );
    });

    it('rejects negative or fractional money amounts cleanly', () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.integer({ max: -1 }),
            fc
              .double({ noNaN: true, noDefaultInfinity: true })
              .filter((n) => !Number.isSafeInteger(n))
          ),
          (badValue) => {
            expect(() => assertNonNegativeInt(badValue)).toThrow(/non-negative integer/);
          }
        )
      );
    });

    it('bounds weighted-average cost between floor and ceil and recovers uniform batches', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 50000 }),
          fc.integer({ min: 0, max: 50000000 }),
          (qty, totalValuePaise) => {
            const avg = computeAvgCostPaise(totalValuePaise, qty);
            expect(Number.isSafeInteger(avg)).toBe(true);
            expect(avg).toBeGreaterThanOrEqual(Math.floor(totalValuePaise / qty));
            expect(avg).toBeLessThanOrEqual(Math.ceil(totalValuePaise / qty));
          }
        )
      );

      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 10000 }),
          fc.integer({ min: 0, max: 100000 }),
          (qty, unitCost) => {
            expect(computeAvgCostPaise(qty * unitCost, qty)).toBe(unitCost);
          }
        )
      );
    });

    it('strictly conserves total paise across any partial then full stock issue', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 5000 }),
          fc.integer({ min: 0, max: 1000000 }),
          fc.integer({ min: 0, max: 5000 }),
          (currentQty, totalValuePaise, rawIssue) => {
            const qty1 = rawIssue % (currentQty + 1);
            const issued1 = computeProportionalValuePaise(totalValuePaise, qty1, currentQty);
            expect(issued1).toBeGreaterThanOrEqual(0);
            expect(issued1).toBeLessThanOrEqual(totalValuePaise);

            const remQty = currentQty - qty1;
            const remValue = totalValuePaise - issued1;
            const issued2 = computeProportionalValuePaise(remValue, remQty, remQty);
            if (remQty > 0) {
              expect(issued1 + issued2).toBe(totalValuePaise);
            } else {
              expect(issued1).toBe(totalValuePaise);
            }
          }
        )
      );
    });
  });

  describe('Cursor and page pagination invariants', () => {
    it('round-trips arbitrary valid cursors cleanly', () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 1, maxLength: 64 }),
          fc.oneof(fc.string(), fc.integer({ min: -1e9, max: 1e9 })),
          (id, sortKey) => {
            const token = encodeCursor(id, sortKey);
            const decoded = decodeCursor(token);
            expect(decoded).toEqual({ id, sortKey });
          }
        )
      );
    });

    it('partitions sorted items completely without overlap or gaps across cursor pages', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 45 }),
          fc.integer({ min: 1, max: 12 }),
          (count, limit) => {
            const allRows = Array.from({ length: count }, (_, idx) => ({
              id: `row-${String(idx).padStart(4, '0')}`,
              sortKey: idx,
            }));

            const collected = [];
            let offset = 0;
            let guard = 0;
            while (guard < 100) {
              guard += 1;
              const windowRows = allRows.slice(offset, offset + limit + 1);
              const page = buildCursorPage(windowRows, limit);
              collected.push(...page.items);
              if (!page.meta.hasMore) {
                expect(page.meta.nextCursor).toBeNull();
                break;
              }
              expect(page.meta.nextCursor).not.toBeNull();
              const decoded = decodeCursor(page.meta.nextCursor);
              const last = page.items[page.items.length - 1];
              expect(decoded).toEqual({ id: last.id, sortKey: last.sortKey });
              offset = Number(decoded.sortKey) + 1;
            }
            expect(collected).toEqual(allRows);
          }
        )
      );
    });

    it('satisfies page pagination upper-bound capacity', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 100 }),
          fc.integer({ min: 1, max: 100 }),
          fc.integer({ min: 0, max: 10000 }),
          (page, limit, total) => {
            const meta = buildPaginationMeta({ page, limit, total });
            expect(meta.totalPages).toBeGreaterThanOrEqual(1);
            expect(meta.totalPages * limit).toBeGreaterThanOrEqual(total);
          }
        )
      );
    });
  });

  describe('Inventory reservation & balance conservation invariants', () => {
    it('never produces negative stock or unbacked value across random movement streams', async () => {
      const orgId = new mongoose.Types.ObjectId();
      const productId = new mongoose.Types.ObjectId();
      const warehouseId = new mongoose.Types.ObjectId();
      const product = { _id: productId, unitCostPaise: 120 };
      const fakeSession = /** @type {import('mongoose').ClientSession} */ ({});

      vi.spyOn(warehouseRepository, 'findByIdAndOrg').mockResolvedValue(null);
      vi.spyOn(inventoryRepository, 'findOrCreateBalance').mockImplementation(async () => null);
      vi.spyOn(inventoryRepository, 'saveBalance').mockResolvedValue(undefined);

      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.oneof(
              fc.record({
                type: fc.constant('receipt'),
                quantity: fc.integer({ min: 1, max: 200 }),
                unitCostPaise: fc.integer({ min: 1, max: 500 }),
              }),
              fc.record({
                type: fc.constant('issue'),
                quantity: fc.integer({ min: 1, max: 250 }),
              }),
              fc.record({
                type: fc.constant('adjustment'),
                quantityDelta: fc.integer({ min: -100, max: 100 }).filter((d) => d !== 0),
                unitCostPaise: fc.integer({ min: 1, max: 500 }),
              })
            ),
            { minLength: 1, maxLength: 25 }
          ),
          async (ops) => {
            const balance = {
              quantity: 0,
              totalValuePaise: 0,
              avgCostPaise: 0,
              toObject: () => ({}),
            };
            let trackedQty = 0;

            for (const op of ops) {
              const prevQty = balance.quantity;
              const prevValue = balance.totalValuePaise;
              const data = {
                ...op,
                productId: productId.toString(),
                warehouseId: warehouseId.toString(),
              };
              try {
                const res = await applyMovementDelta({
                  orgId,
                  sourceBalance: balance,
                  product,
                  data,
                  session: fakeSession,
                });
                trackedQty += res.quantityDelta;
                expect(balance.quantity).toBe(trackedQty);
                expect(balance.quantity).toBeGreaterThanOrEqual(0);
                expect(balance.totalValuePaise).toBeGreaterThanOrEqual(0);
                if (balance.quantity === 0) {
                  expect(balance.totalValuePaise).toBe(0);
                  expect(balance.avgCostPaise).toBe(0);
                }
              } catch (err) {
                // Failed reservations/issues leave balance atomic and untouched
                expect(err.code).toBe('INSUFFICIENT_STOCK');
                expect(balance.quantity).toBe(prevQty);
                expect(balance.totalValuePaise).toBe(prevValue);
              }
            }
          }
        ),
        { numRuns: 40 }
      );
      vi.restoreAllMocks();
    });
  });
});
