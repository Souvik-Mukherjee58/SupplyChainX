import { afterEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { AppError } from '../../src/utils/envelope.js';
import {
  assertNonNegativeInt,
  computeAvgCostPaise,
  computeLineTotalPaise,
  computeProportionalValuePaise,
} from '../../src/utils/money.js';
import {
  buildCursorPage,
  buildPaginationMeta,
  cursorPaginationQuerySchema,
  decodeCursor,
  encodeCursor,
  objectIdSchema,
  paginationQuerySchema,
} from '../../src/utils/pagination.js';
import {
  canTransitionPo,
  canTransitionRequisition,
  convertToPoSchema,
  createRequisitionSchema,
  listPurchaseOrdersQuerySchema,
  listRequisitionsQuerySchema,
  PO_STATUSES,
  PO_TRANSITIONS,
  procurementIdParamSchema,
  receiveGoodsSchema,
  rejectRequisitionSchema,
  REQUISITION_STATUSES,
  REQUISITION_TRANSITIONS,
  versionedActionSchema,
} from '../../src/modules/procurement/schema.js';
import { applyMovementDelta } from '../../src/modules/inventory/movementMath.js';
import { inventoryRepository } from '../../src/modules/inventory/repository.js';
import { warehouseRepository } from '../../src/modules/warehouses/repository.js';
import { rankSuppliersByOnTimeRate } from '../../src/workflows/reorderHelpers.js';
import { computeOrderUpToQty } from '../../src/domain/reorderPolicy.js';

const VALID_OID = '507f1f77bcf86cd799439011';
const VALID_OID_2 = '507f1f77bcf86cd799439012';

describe('Domain unit tests for mutation strength', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates money edge cases (0 boundary, negative, unsafe floats, custom labels)', () => {
    expect(assertNonNegativeInt(0)).toBe(0);
    expect(() => assertNonNegativeInt(-1)).toThrow('amount must be a non-negative integer');
    expect(() => assertNonNegativeInt(-1, 'price')).toThrow('price must be a non-negative integer');
    expect(() => assertNonNegativeInt(12.5)).toThrow('amount must be a non-negative integer');
    expect(computeLineTotalPaise(0, 500)).toBe(0);
    expect(computeLineTotalPaise(4, 250)).toBe(1000);
    expect(() => computeLineTotalPaise(-1, 10)).toThrow('quantity must be a non-negative integer');
    expect(() => computeLineTotalPaise(2, -1)).toThrow(
      'unitCostPaise must be a non-negative integer'
    );
    expect(computeAvgCostPaise(100, 0)).toBe(0);
    expect(computeAvgCostPaise(100, -3)).toBe(0);
    expect(computeAvgCostPaise(105, 2)).toBe(53);
    expect(computeProportionalValuePaise(100, -1, 5)).toBe(0);
    expect(computeProportionalValuePaise(100, 0, 5)).toBe(0);
    expect(computeProportionalValuePaise(100, 2, 0)).toBe(0);
    expect(computeProportionalValuePaise(100, 5, 5)).toBe(100);
    expect(computeProportionalValuePaise(100, 6, 5)).toBe(100);
  });

  it('validates objectIdSchema, pagination schemas, meta rounding, and malformed cursors', () => {
    expect(objectIdSchema.parse(`  ${VALID_OID}  `)).toBe(VALID_OID);
    for (const badId of ['short', `${VALID_OID}a`, `!${VALID_OID.slice(1)}`, `${VALID_OID}!`]) {
      const res = objectIdSchema.safeParse(badId);
      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error.issues[0].message).toBe('Invalid ObjectId');
      }
    }

    expect(paginationQuerySchema.parse({ search: '  bolt  ' })).toEqual({
      page: 1,
      limit: 20,
      search: 'bolt',
    });
    expect(paginationQuerySchema.parse({ page: 2, limit: 100 })).toEqual({
      page: 2,
      limit: 100,
    });
    expect(paginationQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ limit: 101 }).success).toBe(false);

    expect(cursorPaginationQuerySchema.parse({ limit: 100, cursor: ' tok ' })).toEqual({
      limit: 100,
      cursor: 'tok',
    });
    expect(cursorPaginationQuerySchema.parse({ cursor: 'x'.repeat(256) }).cursor).toHaveLength(256);
    expect(cursorPaginationQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(cursorPaginationQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(cursorPaginationQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(cursorPaginationQuerySchema.safeParse({ cursor: 'x'.repeat(257) }).success).toBe(false);

    expect(buildPaginationMeta({ page: 1, limit: 10, total: 0 })).toEqual({
      page: 1,
      limit: 10,
      total: 0,
      totalPages: 1,
    });
    expect(buildPaginationMeta({ page: 2, limit: 10, total: 21 }).totalPages).toBe(3);

    const encoded = encodeCursor('abc', 42);
    expect(decodeCursor(encoded)).toEqual({ id: 'abc', sortKey: 42 });
    expect(decodeCursor(encodeCursor('abc', '2026-01-01'))).toEqual({
      id: 'abc',
      sortKey: '2026-01-01',
    });

    for (const badToken of [
      'not-valid-json!',
      Buffer.from('null').toString('base64url'),
      Buffer.from('42').toString('base64url'),
      Buffer.from(JSON.stringify({ id: '', sortKey: 1 })).toString('base64url'),
      Buffer.from(JSON.stringify({ id: 123, sortKey: 1 })).toString('base64url'),
      Buffer.from(JSON.stringify({ id: 'x', sortKey: true })).toString('base64url'),
    ]) {
      let caught = null;
      try {
        decodeCursor(badToken);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect(caught.code).toBe('INVALID_CURSOR');
      expect(caught.statusCode).toBe(400);
      expect(caught.message).toBe('Malformed pagination cursor');
    }

    expect(buildCursorPage([], 5)).toEqual({
      items: [],
      meta: { limit: 5, hasMore: false, nextCursor: null },
    });
    const exactPage = buildCursorPage([{ id: '1', sortKey: 1 }], 1);
    expect(exactPage.meta.hasMore).toBe(false);
    expect(exactPage.meta.nextCursor).toBeNull();

    const morePage = buildCursorPage(
      [
        { id: '1', sortKey: 1 },
        { id: '2', sortKey: 2 },
      ],
      1
    );
    expect(morePage.items).toEqual([{ id: '1', sortKey: 1 }]);
    expect(morePage.meta.hasMore).toBe(true);
    expect(decodeCursor(morePage.meta.nextCursor)).toEqual({ id: '1', sortKey: 1 });
  });

  it('validates all procurement transition tables and Zod schemas cleanly', () => {
    expect(REQUISITION_STATUSES).toEqual([
      'DRAFT',
      'SUBMITTED',
      'APPROVED',
      'REJECTED',
      'CONVERTED_TO_PO',
      'CANCELLED',
    ]);
    // G2 (J6): CANCELLED added for drafts and approved requisitions, and for unreceived orders.
    expect(REQUISITION_TRANSITIONS.DRAFT).toEqual(['SUBMITTED', 'CANCELLED']);
    expect(REQUISITION_TRANSITIONS.SUBMITTED).toEqual(['APPROVED', 'REJECTED']);
    expect(REQUISITION_TRANSITIONS.APPROVED).toEqual(['CONVERTED_TO_PO', 'CANCELLED']);
    expect(REQUISITION_TRANSITIONS.REJECTED).toEqual([]);
    expect(REQUISITION_TRANSITIONS.CONVERTED_TO_PO).toEqual([]);
    expect(REQUISITION_TRANSITIONS.CANCELLED).toEqual([]);

    expect(PO_STATUSES).toEqual(['OPEN', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED']);
    expect(PO_TRANSITIONS.OPEN).toEqual(['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED']);
    expect(PO_TRANSITIONS.PARTIALLY_RECEIVED).toEqual(['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED']);
    expect(PO_TRANSITIONS.RECEIVED).toEqual(['CLOSED']);
    expect(PO_TRANSITIONS.CLOSED).toEqual([]);
    expect(PO_TRANSITIONS.CANCELLED).toEqual([]);

    expect(canTransitionRequisition('UNKNOWN', 'APPROVED')).toBe(false);
    expect(canTransitionPo('UNKNOWN', 'CLOSED')).toBe(false);

    expect(procurementIdParamSchema.parse({ id: VALID_OID })).toEqual({ id: VALID_OID });
    expect(listRequisitionsQuerySchema.parse({ status: 'DRAFT' }).status).toBe('DRAFT');
    expect(listRequisitionsQuerySchema.safeParse({ extra: 1 }).success).toBe(false);
    expect(listPurchaseOrdersQuerySchema.parse({ status: 'OPEN' }).status).toBe('OPEN');
    expect(listPurchaseOrdersQuerySchema.safeParse({ extra: 1 }).success).toBe(false);

    const reqParsed = createRequisitionSchema.parse({
      warehouseId: VALID_OID,
      items: [{ productId: VALID_OID_2, quantity: 3, unitCostPaise: 0 }],
    });
    expect(reqParsed.supplierId).toBeNull();
    expect(reqParsed.notes).toBe('');
    expect(reqParsed.submit).toBe(false);
    expect(createRequisitionSchema.safeParse({ warehouseId: VALID_OID, items: [] }).success).toBe(
      false
    );
    expect(
      createRequisitionSchema.safeParse({
        warehouseId: VALID_OID,
        notes: 'x'.repeat(401),
        items: [{ productId: VALID_OID_2, quantity: 1 }],
      }).success
    ).toBe(false);
    expect(
      createRequisitionSchema.safeParse({
        warehouseId: VALID_OID,
        items: [{ productId: VALID_OID_2, quantity: 0 }],
      }).success
    ).toBe(false);
    expect(
      createRequisitionSchema.safeParse({
        warehouseId: VALID_OID,
        items: [{ productId: VALID_OID_2, quantity: 1, unitCostPaise: -1 }],
      }).success
    ).toBe(false);

    expect(versionedActionSchema.parse({ version: 1 })).toEqual({ version: 1 });
    expect(versionedActionSchema.safeParse({ version: 0 }).success).toBe(false);

    expect(rejectRequisitionSchema.parse({ version: 1, reason: '  nope  ' })).toEqual({
      version: 1,
      reason: 'nope',
    });
    expect(rejectRequisitionSchema.parse({ version: 1 }).reason).toBe('');
    expect(rejectRequisitionSchema.safeParse({ version: 0, reason: 'x'.repeat(301) }).success).toBe(
      false
    );

    expect(
      convertToPoSchema.parse({
        version: 1,
        supplierId: VALID_OID,
        expectedDeliveryDate: '2026-12-30',
      }).version
    ).toBe(1);
    expect(convertToPoSchema.safeParse({ version: 0, supplierId: VALID_OID }).success).toBe(false);

    const recParsed = receiveGoodsSchema.parse({
      version: 1,
      notes: '  ok  ',
      items: [{ productId: VALID_OID, quantityReceived: 1 }],
    });
    expect(recParsed.notes).toBe('ok');
    expect(
      receiveGoodsSchema.parse({
        version: 1,
        items: [{ productId: VALID_OID, quantityReceived: 2 }],
      }).notes
    ).toBe('');
    expect(
      receiveGoodsSchema.safeParse({
        version: 1,
        notes: 'x'.repeat(401),
        items: [],
      }).success
    ).toBe(false);
    expect(
      receiveGoodsSchema.safeParse({
        version: 0,
        items: [{ productId: VALID_OID, quantityReceived: 0 }],
      }).success
    ).toBe(false);
  });

  it('exercises receipt, issue, adjustment, and transfer paths in movementMath', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();
    const wh1 = new mongoose.Types.ObjectId();
    const wh2 = new mongoose.Types.ObjectId();
    const product = { _id: productId, unitCostPaise: 50 };
    const session = /** @type {import('mongoose').ClientSession} */ ({});

    const source = { quantity: 0, totalValuePaise: 0, avgCostPaise: 0, toObject: () => ({}) };
    const dest = { quantity: 5, totalValuePaise: 250, avgCostPaise: 50, toObject: () => ({}) };

    // Positive adjustment from 0 stock uses product.unitCostPaise (50)
    const adjZero = await applyMovementDelta({
      orgId,
      sourceBalance: source,
      product,
      data: {
        type: 'adjustment',
        productId: productId.toString(),
        warehouseId: wh1.toString(),
        quantityDelta: 2,
      },
      session,
    });
    expect(adjZero.unitCostPaise).toBe(50);
    expect(source.quantity).toBe(2);

    // Receipt at 80 updates avgCostPaise to (100 + 640)/10 = 74
    await applyMovementDelta({
      orgId,
      sourceBalance: source,
      product,
      data: {
        type: 'receipt',
        productId: productId.toString(),
        warehouseId: wh1.toString(),
        quantity: 8,
        unitCostPaise: 80,
      },
      session,
    });
    expect(source.quantity).toBe(10);
    expect(source.totalValuePaise).toBe(740);
    expect(source.avgCostPaise).toBe(74);

    // Positive adjustment when stock > 0 and no unitCostPaise uses source.avgCostPaise (74), NOT product (50)
    const posAdj = await applyMovementDelta({
      orgId,
      sourceBalance: source,
      product,
      data: {
        type: 'adjustment',
        productId: productId.toString(),
        warehouseId: wh1.toString(),
        quantityDelta: 2,
      },
      session,
    });
    expect(posAdj.unitCostPaise).toBe(74);
    expect(source.quantity).toBe(12);

    // Issue when avgCostPaise is 0 falls back to computeAvgCostPaise
    const zeroAvgBal = { quantity: 4, totalValuePaise: 120, avgCostPaise: 0, toObject: () => ({}) };
    const issuedZeroAvg = await applyMovementDelta({
      orgId,
      sourceBalance: zeroAvgBal,
      product,
      data: {
        type: 'issue',
        productId: productId.toString(),
        warehouseId: wh1.toString(),
        quantity: 4,
      },
      session,
    });
    expect(issuedZeroAvg.unitCostPaise).toBe(30);
    expect(issuedZeroAvg.destinationBalance).toBeNull();
    expect(zeroAvgBal.quantity).toBe(0);

    // Exact issue of remaining stock succeeds while over-issue rejects with exact message
    await expect(
      applyMovementDelta({
        orgId,
        sourceBalance: source,
        product,
        data: {
          type: 'issue',
          productId: productId.toString(),
          warehouseId: wh1.toString(),
          quantity: 13,
        },
        session,
      })
    ).rejects.toThrow('Insufficient stock for issue');

    const negAdj = await applyMovementDelta({
      orgId,
      sourceBalance: source,
      product,
      data: {
        type: 'adjustment',
        productId: productId.toString(),
        warehouseId: wh1.toString(),
        quantityDelta: -2,
      },
      session,
    });
    expect(negAdj.quantityDelta).toBe(-2);
    expect(negAdj.destinationBalance).toBeNull();
    expect(source.quantity).toBe(10);

    vi.spyOn(warehouseRepository, 'findByIdAndOrg').mockResolvedValueOnce(null);
    await expect(
      applyMovementDelta({
        orgId,
        sourceBalance: source,
        product,
        data: {
          type: 'transfer',
          productId: productId.toString(),
          warehouseId: wh1.toString(),
          destinationWarehouseId: wh2.toString(),
          quantity: 4,
        },
        session,
      })
    ).rejects.toThrow('Destination warehouse not found');

    vi.spyOn(warehouseRepository, 'findByIdAndOrg').mockResolvedValueOnce({ _id: wh2 });
    await expect(
      applyMovementDelta({
        orgId,
        sourceBalance: source,
        product,
        data: {
          type: 'transfer',
          productId: productId.toString(),
          warehouseId: wh1.toString(),
          destinationWarehouseId: wh2.toString(),
          quantity: 99,
        },
        session,
      })
    ).rejects.toThrow('Insufficient stock for transfer');

    vi.spyOn(warehouseRepository, 'findByIdAndOrg').mockResolvedValueOnce({ _id: wh2 });
    const findOrCreateSpy = vi
      .spyOn(inventoryRepository, 'findOrCreateBalance')
      .mockResolvedValueOnce(dest);
    const saveSpy = vi.spyOn(inventoryRepository, 'saveBalance').mockResolvedValueOnce(undefined);

    const transferRes = await applyMovementDelta({
      orgId,
      sourceBalance: source,
      product,
      data: {
        type: 'transfer',
        productId: productId.toString(),
        warehouseId: wh1.toString(),
        destinationWarehouseId: wh2.toString(),
        quantity: 4,
      },
      session,
    });
    expect(findOrCreateSpy).toHaveBeenCalledWith(
      { orgId, productId: product._id, warehouseId: wh2 },
      session
    );
    expect(source.quantity).toBe(6);
    expect(dest.quantity).toBe(9);
    expect(dest.avgCostPaise).toBe(Math.round(dest.totalValuePaise / 9));
    expect(transferRes.destinationBalance).toBe(dest);
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('ranks active suppliers deterministically and computes reorder suggestion math', () => {
    const id1 = new mongoose.Types.ObjectId();
    const id2 = new mongoose.Types.ObjectId();
    const id3 = new mongoose.Types.ObjectId();
    const id4 = new mongoose.Types.ObjectId();

    const ranked = rankSuppliersByOnTimeRate([
      { _id: id1, name: 'Inactive', isActive: false, totalDeliveries: 10, onTimeDeliveries: 10 },
      { _id: id2, name: 'Slow Tie', totalDeliveries: 10, onTimeDeliveries: 8, leadTimeDays: 9 },
      {
        _id: id3,
        name: 'High Vol Tie',
        totalDeliveries: 20,
        onTimeDeliveries: 16,
        leadTimeDays: 5,
      },
      { _id: id4, name: 'Fast Best', totalDeliveries: 10, onTimeDeliveries: 9, leadTimeDays: 2 },
    ]);
    expect(ranked.map((s) => s.name)).toEqual(['Fast Best', 'High Vol Tie', 'Slow Tie']);

    const tieLead = rankSuppliersByOnTimeRate([
      { _id: id1, name: 'Lead8', totalDeliveries: 5, onTimeDeliveries: 4, leadTimeDays: 8 },
      { _id: id2, name: 'Lead3', totalDeliveries: 5, onTimeDeliveries: 4, leadTimeDays: 3 },
    ]);
    expect(tieLead.map((s) => s.name)).toEqual(['Lead3', 'Lead8']);

    const zeroDeliv = rankSuppliersByOnTimeRate([{ _id: id1, name: 'New' }]);
    expect(zeroDeliv[0].onTimeRate).toBe(0);

    // H1: the quantity tops stock up to the (rounded-up) reorder level, the lead-time quantile.
    const calcDefault = computeOrderUpToQty({ currentStock: 3, reorderLevel: 15.2 });
    expect(calcDefault.reorderLevel).toBe(16);
    expect(calcDefault.suggestedQty).toBe(13);

    // Stock above the level orders nothing (before H1 the formula ordered at least 1).
    const calcMin = computeOrderUpToQty({ currentStock: 500, reorderLevel: 2 });
    expect(calcMin.suggestedQty).toBe(0);
    expect(calcMin.coveredByStock).toBe(true);
    expect(calcMin.explanation).toContain('Suggested qty = reorderLevel(2)');
  });
});
